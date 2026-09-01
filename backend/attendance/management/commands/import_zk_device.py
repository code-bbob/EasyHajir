from __future__ import annotations

import json
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from zk import ZK

from attendance.models import AttendanceEvent
from attendance.services import parse_event_code, rebuild_daily_attendance_summary
from device.models import BiometricDevice, EmployeeBiometricMapping
from enterprise.models import Branch, Department, Employee, Enterprise

BACKUP_SUFFIX_USERS = "_users_backup.json"
BACKUP_SUFFIX_ATTENDANCE = "_attendance_backup.json"

NEXT_EVENT_MAP = {
    AttendanceEvent.CHECK_IN: AttendanceEvent.CHECK_OUT,
    AttendanceEvent.CHECK_OUT: AttendanceEvent.CHECK_IN,
    AttendanceEvent.BREAK_OUT: AttendanceEvent.BREAK_IN,
    AttendanceEvent.BREAK_IN: AttendanceEvent.BREAK_OUT,
    AttendanceEvent.OT_IN: AttendanceEvent.OT_OUT,
    AttendanceEvent.OT_OUT: AttendanceEvent.OT_IN,
}


def _aware(dt: datetime) -> datetime:
    if timezone.is_naive(dt):
        return timezone.make_aware(dt, timezone.get_current_timezone())
    return dt


def _clean_name(raw: object) -> str:
    return str(raw or "").replace("\x00", "").strip()


class Command(BaseCommand):
    help = (
        "Import users and historical attendance from a standalone ZKTeco device "
        "(or a previously exported backup) into an EziHR enterprise."
    )

    def add_arguments(self, parser):
        parser.add_argument("--enterprise-id", type=int, required=True)
        parser.add_argument("--ip", default="", help="Device IP on the LAN")
        parser.add_argument("--port", type=int, default=4370)
        parser.add_argument("--password", type=int, default=0)
        parser.add_argument("--timeout", type=int, default=10)
        parser.add_argument("--udp", action="store_true", help="Force UDP instead of TCP")
        parser.add_argument(
            "--serial",
            default="",
            help="Serial number to register the device under (auto-detected from the device if omitted)",
        )
        parser.add_argument("--device-name", default="", help="Friendly name for the registered device")
        parser.add_argument("--branch-id", type=int, default=None, help="Branch assigned to newly created employees")
        parser.add_argument(
            "--department-id", type=int, default=None, help="Department assigned to newly created employees"
        )
        parser.add_argument(
            "--infer-punches",
            action="store_true",
            help="Ignore the device status codes and alternate check-in/check-out chronologically per user",
        )
        parser.add_argument("--skip-users", action="store_true")
        parser.add_argument("--skip-attendance", action="store_true")
        parser.add_argument("--export-only", action="store_true", help="Only dump device data to JSON, no DB writes")
        parser.add_argument(
            "--restore-from",
            default="",
            help="Path to a *_attendance_backup.json exported with --export-only (imports from files instead of device)",
        )
        parser.add_argument("--backup-dir", default=".", help="Directory for JSON backups")
        parser.add_argument("--dry-run", action="store_true", help="Show what would be imported without writing")

    # ------------------------------------------------------------------
    # device extraction
    # ------------------------------------------------------------------

    def _read_from_device(self, options) -> tuple[str, str, list[dict], list[dict]]:
        if not options["ip"]:
            raise CommandError("--ip is required when reading from a device")
        zk = ZK(
            options["ip"],
            port=options["port"],
            timeout=options["timeout"],
            password=options["password"],
            force_udp=options["udp"],
            ommit_ping=False,
        )
        try:
            conn = zk.connect()
        except Exception as exc:
            raise CommandError(f"Could not connect to device at {options['ip']}:{options['port']}: {exc}") from exc

        self.stdout.write(f"Connected to device at {options['ip']}:{options['port']}")
        try:
            conn.disable_device()
            serial = options["serial"] or _clean_name(conn.get_serialnumber())
            try:
                device_model = _clean_name(conn.get_device_name())
            except Exception:
                device_model = ""
            users = [] if options["skip_users"] else self._serialize_users(conn.get_users())
            attendance = [] if options["skip_attendance"] else self._serialize_attendance(conn.get_attendance())
        finally:
            try:
                conn.enable_device()
            except Exception:
                pass
            conn.disconnect()
        if not serial:
            serial = f"ZK-{options['ip']}"
            self.stdout.write(self.style.WARNING(f"Device did not report a serial, using '{serial}'"))
        return serial, device_model, users, attendance

    @staticmethod
    def _serialize_users(users) -> list[dict]:
        out = []
        for u in users:
            out.append(
                {
                    "uid": getattr(u, "uid", None),
                    "user_id": _clean_name(getattr(u, "user_id", "")),
                    "name": _clean_name(getattr(u, "name", "")),
                    "privilege": getattr(u, "privilege", 0),
                    "card": getattr(u, "card", 0),
                    "group_id": getattr(u, "group_id", ""),
                }
            )
        return out

    @staticmethod
    def _serialize_attendance(records) -> list[dict]:
        out = []
        for r in records:
            ts = getattr(r, "timestamp", None)
            if isinstance(ts, datetime):
                ts_str = ts.strftime("%Y-%m-%d %H:%M:%S")
            else:
                ts_str = str(ts or "")
            out.append(
                {
                    "user_id": _clean_name(getattr(r, "user_id", "")),
                    "timestamp": ts_str,
                    "status": getattr(r, "status", None),
                    "punch": getattr(r, "punch", None),
                }
            )
        return out

    def _write_backups(self, options, serial, device_model, users, attendance):
        backup_dir = Path(options["backup_dir"])
        backup_dir.mkdir(parents=True, exist_ok=True)
        stamp = timezone.now().strftime("%Y%m%d_%H%M%S")
        users_path = backup_dir / f"{stamp}_{serial}{BACKUP_SUFFIX_USERS}"
        attendance_path = backup_dir / f"{stamp}_{serial}{BACKUP_SUFFIX_ATTENDANCE}"
        users_path.write_text(json.dumps({"serial": serial, "device_model": device_model, "users": users}, indent=2))
        attendance_path.write_text(json.dumps({"serial": serial, "attendance": attendance}, indent=2))
        self.stdout.write(f"Wrote backups: {users_path}, {attendance_path}")
        return attendance_path

    def _load_backup(self, options):
        path = Path(options["restore_from"])
        if not path.exists():
            raise CommandError(f"Backup file not found: {path}")
        data = json.loads(path.read_text())
        serial = options["serial"] or _clean_name(data.get("serial"))
        if not serial:
            raise CommandError("Backup has no serial and --serial was not given")
        users_path = path.with_name(path.name.replace(BACKUP_SUFFIX_ATTENDANCE, BACKUP_SUFFIX_USERS))
        users = []
        if not options["skip_users"]:
            if users_path.exists():
                users = json.loads(users_path.read_text()).get("users", [])
            else:
                self.stdout.write(self.style.WARNING(f"No users backup next to {path}, importing attendance only"))
        return serial, _clean_name(data.get("device_model")), users, data.get("attendance", [])

    # ------------------------------------------------------------------
    # planning
    # ------------------------------------------------------------------

    def _plan_employees(self, options, enterprise, users):
        branch = department = None
        if options["branch_id"]:
            branch = Branch.objects.filter(id=options["branch_id"], enterprise=enterprise).first()
            if branch is None:
                raise CommandError(f"Branch {options['branch_id']} does not belong to enterprise {enterprise.id}")
        if options["department_id"]:
            department = Department.objects.filter(id=options["department_id"], enterprise=enterprise).first()
            if department is None:
                raise CommandError(f"Department {options['department_id']} does not belong to enterprise {enterprise.id}")

        employees_by_code: dict[str, Employee] = {}
        for e in Employee.objects.filter(enterprise=enterprise).exclude(employee_code=""):
            employees_by_code.setdefault(e.employee_code, e)

        seen_codes = set()
        matched, to_create = [], []
        for u in users:
            code = _clean_name(u.get("user_id"))
            if not code or code in seen_codes:
                continue
            seen_codes.add(code)
            employee = employees_by_code.get(code)
            if employee:
                matched.append((employee, code))
            else:
                to_create.append(
                    Employee(
                        enterprise=enterprise,
                        branch=branch,
                        department=department,
                        employee_code=code,
                        name=_clean_name(u.get("name")) or f"User {code}",
                        role="employee",
                    )
                )
        return matched, to_create, branch

    def _plan_events(self, options, enterprise, employees_by_code, attendance_rows):
        now = timezone.now()
        far_future = now + timedelta(days=1)
        infer = options["infer_punches"]

        grouped: dict[str, list[tuple[datetime, dict]]] = defaultdict(list)
        unknown_codes = set()
        for row in attendance_rows:
            code = _clean_name(row.get("user_id"))
            employee = employees_by_code.get(code)
            if employee is None:
                unknown_codes.add(code or "<blank>")
                continue
            raw_ts = row.get("timestamp")
            if isinstance(raw_ts, datetime):
                ts = _aware(raw_ts)
            elif isinstance(raw_ts, str) and raw_ts.strip():
                ts = _aware(datetime.strptime(raw_ts.strip()[:19], "%Y-%m-%d %H:%M:%S"))
            else:
                continue
            grouped[code].append((ts, row))

        existing_keys = set(
            AttendanceEvent.objects.filter(
                employee__enterprise=enterprise, employee__employee_code__in=list(grouped.keys())
            ).values_list("employee__employee_code", "event_time", "event_type")
        )

        pending, seen_batch = [], set()
        duplicates = skipped_future = 0
        summary_dates = set()
        for code, rows in grouped.items():
            employee = employees_by_code[code]
            rows.sort(key=lambda item: item[0])
            prev_type = None
            for ts, row in rows:
                status = parse_event_code(row.get("status"))
                if infer or status is None:
                    event_type = AttendanceEvent.CHECK_IN if prev_type is None else NEXT_EVENT_MAP[prev_type]
                else:
                    event_type = status
                prev_type = event_type

                if ts > far_future:
                    skipped_future += 1
                    continue
                key = (code, ts, event_type)
                if key in existing_keys or key in seen_batch:
                    duplicates += 1
                    continue
                seen_batch.add(key)
                payload = {"status": row.get("status"), "punch": row.get("punch")}
                pending.append((employee, ts, event_type, payload))
                summary_dates.add((code, timezone.localdate(ts)))
        return pending, summary_dates, duplicates, skipped_future, unknown_codes

    # ------------------------------------------------------------------
    # main
    # ------------------------------------------------------------------

    def handle(self, *args, **options):
        enterprise = Enterprise.objects.filter(id=options["enterprise_id"]).first()
        if enterprise is None:
            raise CommandError(f"Enterprise with id {options['enterprise_id']} does not exist")

        if options["restore_from"]:
            serial, device_model, users, attendance = self._load_backup(options)
        else:
            serial, device_model, users, attendance = self._read_from_device(options)
        self.serial = serial

        if options["export_only"]:
            self._write_backups(options, serial, device_model, users, attendance)
            self.stdout.write(self.style.SUCCESS(f"Export done: {len(users)} users, {len(attendance)} attendance rows"))
            return

        self.stdout.write(
            f"Enterprise: {enterprise.name} ({enterprise.id}) | device serial: {serial} | "
            f"{len(users)} device users, {len(attendance)} attendance rows"
        )

        matched, employees_to_create, branch = self._plan_employees(options, enterprise, users)
        employees_by_code = {code: emp for emp, code in matched}

        pending = []
        summary_dates = set()
        duplicates = skipped_future = 0
        unknown_codes: set = set()
        if attendance:
            provisional = dict(employees_by_code)
            provisional.update({emp.employee_code: emp for emp in employees_to_create})
            pending, summary_dates, duplicates, skipped_future, unknown_codes = self._plan_events(
                options, enterprise, provisional, attendance
            )

        cap = enterprise.max_alowed_employees or 0
        current_count = Employee.objects.filter(enterprise=enterprise).count()
        if cap and current_count + len(employees_to_create) > cap:
            self.stdout.write(
                self.style.WARNING(
                    f"Importing {len(employees_to_create)} new employees exceeds max_alowed_employees={cap}"
                )
            )

        if unknown_codes:
            sample = ", ".join(sorted(unknown_codes)[:10])
            self.stdout.write(
                self.style.WARNING(
                    f"{len(unknown_codes)} device user_ids have no employee match and will be skipped: {sample}"
                )
            )

        self.stdout.write(
            f"Plan: create {len(employees_to_create)} employees | matched {len(matched)} existing | "
            f"insert {len(pending)} attendance events ({duplicates} duplicates skipped, "
            f"{skipped_future} future-dated skipped) | rebuild {len(summary_dates)} daily summaries"
        )
        if options["dry_run"]:
            self.stdout.write(self.style.SUCCESS("Dry run complete, nothing was written"))
            return

        with transaction.atomic():
            if employees_to_create:
                created = Employee.objects.bulk_create(employees_to_create, batch_size=500)
                for emp in created:
                    employees_by_code[emp.employee_code] = emp
                self.stdout.write(f"Created {len(created)} employees")

            device_defaults = {
                "enterprise": enterprise,
                "branch": branch,
                "is_active": True,
                "device_ip": options["ip"],
                "device_port": options["port"],
            }
            if options["device_name"]:
                device_defaults["name"] = options["device_name"]
            if device_model:
                device_defaults["device_model"] = device_model

            device = BiometricDevice.objects.filter(serial_number=serial).first()
            if device is None:
                device = BiometricDevice.objects.create(serial_number=serial, **device_defaults)
                self.stdout.write(f"Registered device '{device}'")
            else:
                if device.enterprise_id not in (None, enterprise.id):
                    raise CommandError(
                        f"Device serial {serial} is already registered to a different enterprise "
                        f"(id={device.enterprise_id}). Resolve that first or pass a distinct --serial."
                    )
                for field, value in device_defaults.items():
                    if value not in (None, "") or field == "branch":
                        setattr(device, field, value)
                device.save()
                self.stdout.write(f"Updated existing device '{device}'")

            existing_mappings = set(
                EmployeeBiometricMapping.objects.filter(device=device).values_list("device_user_id", flat=True)
            )
            mappings = [
                EmployeeBiometricMapping(employee=emp, device=device, device_user_id=code)
                for code, emp in employees_by_code.items()
                if code not in existing_mappings
            ]
            if mappings:
                EmployeeBiometricMapping.objects.bulk_create(mappings, batch_size=500, ignore_conflicts=True)
                self.stdout.write(f"Created {len(mappings)} biometric mappings")

            event_rows = [
                AttendanceEvent(
                    employee_id=employee.id,
                    event_type=event_type,
                    event_time=ts,
                    device_serial=self.serial[:64],
                    raw_payload=payload,
                    source="zkt_import",
                )
                for employee, ts, event_type, payload in pending
            ]
            for i in range(0, len(event_rows), 1000):
                AttendanceEvent.objects.bulk_create(event_rows[i : i + 1000], batch_size=1000)
            self.stdout.write(f"Inserted {len(event_rows)} attendance events")

            for code, attendance_date in sorted(summary_dates):
                employee = employees_by_code.get(code)
                if employee:
                    rebuild_daily_attendance_summary(employee, attendance_date)
            self.stdout.write(f"Rebuilt {len(summary_dates)} daily attendance summaries")

        self.stdout.write(
            self.style.SUCCESS(
                f"Import complete for {enterprise.name}: {len(employees_to_create)} employees created, "
                f"{len(matched)} matched, {len(pending)} events, {len(summary_dates)} day summaries"
            )
        )
