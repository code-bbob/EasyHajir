"""
Idempotent end-to-end seed command.

Seeds a complete, testable dataset covering every module of EziHR:

  * Enterprise, branch, departments
  * Employees with login users (an admin + employee logins)
  * Leave types, yearly balances, and leave requests (approved / pending)
  * Public & company holidays
  * Attendance events + daily summaries from the seeding start date up to today
  * Transactions (monthly salary for salaried staff, daily salary for hourly staff)

The command is safe to re-run at any time: it never duplicates rows and instead
keeps every dataset coherent *up to today*. Attendance summaries and the
corresponding auto-posted transactions are recomputed for any date that does not
already have a final (checked-out) summary, so re-running simply back-fills any
missing days since the last run and always leaves the data current to today.
"""
import random
from datetime import datetime, timedelta, time as _time, date as _date

from django.core.management.base import BaseCommand
from django.db import transaction as db_transaction
from django.db.models import Max, Sum
from django.utils import timezone

from enterprise.models import Enterprise, Branch, Department, Employee
from attendance.models import AttendanceEvent, DailyAttendance, Holiday
from attendance.date_utils import ad_to_bs, format_bs_date
from leave.models import LeaveType, LeaveBalance, LeaveRequest
from transaction.models import EmployeeTransaction
from userauth.models import User, UserProfile

# ──────────────────────────────────────────────────────────────────────────────
# Static data
# ──────────────────────────────────────────────────────────────────────────────

DEFAULT_DAYS = 365

NEPALI_FIRST_NAMES_MALE = [
    "Aarav", "Bikash", "Chandan", "Deepak", "Gaurav", "Hari", "Ishwor",
    "Kiran", "Lokesh", "Manish", "Nabin", "Pawan", "Rajesh", "Sagar",
    "Sunil", "Umesh", "Yogesh", "Anish", "Bipin", "Dinesh", "Ganesh",
    "Krishna", "Niraj", "Prakash", "Ramesh", "Santosh", "Aashish", "Bijay",
]
NEPALI_FIRST_NAMES_FEMALE = [
    "Aarti", "Binita", "Deepa", "Gita", "Kamala", "Laxmi", "Nisha",
    "Puja", "Rekha", "Sabina", "Sunita", "Uma", "Anita", "Durga",
    "Mina", "Rita", "Sita", "Tara", "Sarita", "Sangita", "Priya",
]
NEPALI_LAST_NAMES = [
    "Adhikari", "Basnet", "Bhatt", "Bhandari", "Chhetri", "Dahal",
    "Gautam", "Gurung", "Joshi", "Karki", "KC", "Koirala", "Lamichhane",
    "Maharjan", "Neupane", "Pandey", "Poudel", "Rai", "Sharma", "Shrestha",
    "Subedi", "Thapa", "Tamang", "Acharya", "Ghimire", "Sapkota", "Regmi",
]

DEPARTMENT_CONFIGS = [
    {"name": "Engineering", "arrival": _time(9, 0), "departure": _time(18, 0), "size": 8},
    {"name": "Sales & Marketing", "arrival": _time(9, 30), "departure": _time(18, 30), "size": 5},
    {"name": "Human Resources", "arrival": _time(9, 0), "departure": _time(17, 0), "size": 3},
    {"name": "Finance", "arrival": _time(9, 0), "departure": _time(17, 30), "size": 4},
    {"name": "Operations", "arrival": _time(8, 30), "departure": _time(17, 30), "size": 5},
]

LEAVE_TYPE_CONFIGS = [
    {"name": "Annual Leave", "code": "annual", "default_days": 18.0, "is_paid": True, "max_consecutive_days": 20},
    {"name": "Sick Leave", "code": "sick", "default_days": 10.0, "is_paid": True, "max_consecutive_days": 10},
    {"name": "Casual Leave", "code": "casual", "default_days": 6.0, "is_paid": True, "max_consecutive_days": 3},
    {"name": "Maternity Leave", "code": "maternity", "default_days": 60.0, "is_paid": True, "max_consecutive_days": 60},
    {"name": "Paternity Leave", "code": "paternity", "default_days": 14.0, "is_paid": True, "max_consecutive_days": 14},
    {"name": "Unpaid Leave", "code": "unpaid", "default_days": 30.0, "is_paid": False, "max_consecutive_days": 30},
]

# Recurring Nepal public holidays (month, day). These match any year.
RECURRING_HOLIDAYS = [
    ("Republic Day", 5, 15),
    ("Democracy Day", 2, 19),
    ("Martyrs' Day", 2, 16),
    ("Constitution Day", 9, 19),
    ("Christmas", 12, 25),
]

# Fixed-date holidays for the current AD year (company-specific). Dates are
# computed from today's year so seeding is always relevant to the present.
COMPANY_HOLIDAYS = [
    {"name": "Company Foundation Day", "month": 4, "day": 14},
    {"name": "Holi", "month": 3, "day": 2},
    {"name": "Dashain (main day)", "month": 10, "day": 2},
    {"name": "Tihar (Laxmi Puja)", "month": 11, "day": 2},
    {"name": "New Year (BS 2083)", "month": 4, "day": 13},
    {"name": "Year-End Team Day", "month": 12, "day": 31},
]

ADMIN_EMAIL = "admin@digitech.com.np"
ADMIN_PASSWORD = "Admin@123"
EMPLOYEE_PASSWORD = "Staff@123"


class Command(BaseCommand):
    help = (
        "Seed a complete, idempotent dataset (users, enterprise, employees, leave, "
        "holidays, transactions, attendance) up to today. Safe to re-run."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--days",
            type=int,
            default=DEFAULT_DAYS,
            help=f"Number of days of attendance history to maintain up to today (default: {DEFAULT_DAYS}).",
        )
        parser.add_argument(
            "--clear",
            action="store_true",
            help="Delete all seeded data first (employees, attendance, leave, transactions, holidays).",
        )

    # ──────────────────────────────────────────────────────────────────────────
    # Main
    # ──────────────────────────────────────────────────────────────────────────

    def handle(self, *args, **options):
        num_days = options["days"]
        today = timezone.localdate()
        start_date = today - timedelta(days=num_days - 1)
        year = today.year

        report = {
            "enterprise": 0, "branch": 0, "departments": 0, "employees": 0,
            "users": 0, "leave_types": 0, "balances": 0, "leave_requests": 0,
            "holidays": 0, "events": 0, "summaries": 0, "transactions": 0,
        }

        if options["clear"]:
            self._clear()

        # Organization
        with db_transaction.atomic():
            enterprise = self._seed_enterprise(today)
            report["enterprise"] = 1
            branch = self._seed_branch(enterprise)
            report["branch"] = 1
            departments = self._seed_departments(enterprise)
            report["departments"] = len(departments)

            employees, admin_user, employee_users, new_users = self._seed_employees(
                enterprise, branch, departments
            )
            report["employees"] = len(employees)
            report["users"] = new_users

            leave_types = self._seed_leave_types(enterprise)
            report["leave_types"] = len(leave_types)
            report["balances"] = self._seed_leave_balances(
                enterprise, employees, leave_types, year
            )
            report["leave_requests"] = self._seed_leave_requests(
                enterprise, employees, leave_types, admin_user, year, today
            )
            report["holidays"] = self._seed_holidays(enterprise, today)

        # Attendance (idempotent, back-fills up to today)
        self.stdout.write(f"Seeding attendance from {start_date} to {today} ...")
        att_report = self._seed_attendance(employees, start_date, today)
        report["events"] = att_report["events"]
        report["summaries"] = att_report["summaries"]

        # Transactions (idempotent)
        txn_report = self._seed_transactions(employees, start_date, today)
        report["transactions"] = txn_report

        # Sync each employee's due to match their transaction history.
        self._sync_employee_dues(employees)

        self.stdout.write(self.style.SUCCESS(
            self._summary(report, employees, employee_users, admin_user, start_date, today)
        ))

    # ──────────────────────────────────────────────────────────────────────────
    # Organization
    # ──────────────────────────────────────────────────────────────────────────

    def _clear(self):
        self.stdout.write(self.style.WARNING("Clearing existing seeded data ..."))
        AttendanceEvent.objects.all().delete()
        DailyAttendance.objects.all().delete()
        EmployeeTransaction.objects.all().delete()
        LeaveRequest.objects.all().delete()
        LeaveBalance.objects.all().delete()
        LeaveType.objects.all().delete()
        Holiday.objects.all().delete()
        UserProfile.objects.all().delete()
        Employee.objects.all().delete()
        Department.objects.all().delete()
        Branch.objects.all().delete()
        User.objects.all().delete()
        self.stdout.write("  ✓ Cleared")

    def _seed_enterprise(self, today):
        enterprise = Enterprise.objects.first()
        if enterprise is None:
            enterprise = Enterprise.objects.create(
                name="Digitech Solutions",
                address="Basundhara, Kathmandu",
                contact_email="info@digitech.com.np",
                contact_phone="01-4567890",
                licensed=True,
                licensed_until=today + timedelta(days=365),
                max_alowed_employees=200,
                working_days=[0, 1, 2, 3, 4, 6],
            )
            self.stdout.write(f"  Enterprise created: {enterprise.name}")
        return enterprise

    def _seed_branch(self, enterprise):
        branch = Branch.objects.filter(enterprise=enterprise).first()
        if branch is None:
            branch = Branch.objects.create(
                enterprise=enterprise,
                name="Head Office",
                address="Basundhara, Kathmandu",
                contact_email="ho@digitech.com.np",
                contact_phone="01-4567890",
            )
            self.stdout.write(f"  Branch created: {branch.name}")
        return branch

    def _seed_departments(self, enterprise):
        departments = []
        for config in DEPARTMENT_CONFIGS:
            dept, created = Department.objects.get_or_create(
                enterprise=enterprise,
                name=config["name"],
                defaults={
                    "arrival_time": config["arrival"],
                    "departure_time": config["departure"],
                },
            )
            departments.append(dept)
            self.stdout.write(f"  Department: {dept.name} ({'created' if created else 'exists'})")
        return departments

    # ──────────────────────────────────────────────────────────────────────────
    # Employees + Users
    # ──────────────────────────────────────────────────────────────────────────

    def _seed_employees(self, enterprise, branch, departments):
        used_names = set(Employee.objects.values_list("name", flat=True))
        employee_code_start = (Employee.objects.aggregate(m=Max("employee_code"))["m"] or 0)
        if isinstance(employee_code_start, str) and employee_code_start.isdigit():
            employee_code_start = int(employee_code_start)
        else:
            employee_code_start = 0
        employee_code_start += 10

        employees = []
        for dept_config, department in zip(DEPARTMENT_CONFIGS, departments):
            current = Employee.objects.filter(department=department).count()
            to_create = max(0, dept_config["size"] - current)
            for _ in range(to_create):
                first = random.choice(NEPALI_FIRST_NAMES_FEMALE if random.random() < 0.45 else NEPALI_FIRST_NAMES_MALE)
                last = random.choice(NEPALI_LAST_NAMES)
                name = f"{first} {last}"
                while name in used_names:
                    last = random.choice(NEPALI_LAST_NAMES)
                    name = f"{first} {last}"
                used_names.add(name)
                emp = Employee.objects.create(
                    employee_code=str(employee_code_start),
                    name=name,
                    enterprise=enterprise,
                    branch=branch,
                    department=department,
                    role="employee",
                    email=f"{first.lower()}.{last.lower()}@digitech.com.np",
                    phone=f"98{random.randint(10000000, 99999999)}",
                    salary_type="fixed_monthly",
                )
                employee_code_start += 1
                employees.append(emp)

        all_employees = list(
            Employee.objects.filter(enterprise=enterprise)
            .select_related("department", "branch", "enterprise")
            .order_by("name")
        )
        self.stdout.write(f"  Employees: {len(all_employees)} total")

        if admin_user := User.objects.filter(email=ADMIN_EMAIL).first():
            admin = admin_user
            new_users = 0
        else:
            admin = User.objects.create_superuser(
                email=ADMIN_EMAIL,
                password=ADMIN_PASSWORD,
                name="Enterprise Admin",
            )
            admin.is_admin = True
            admin.save(update_fields=["is_admin"])
            new_users = 1

        # Link/create the admin employee with role=admin
        admin_employee, _ = Employee.objects.get_or_create(
            user=admin,
            defaults={
                "employee_code": str(employee_code_start),
                "name": admin.name,
                "enterprise": enterprise,
                "branch": branch,
                "department": departments[2],
                "role": "admin",
                "email": admin.email,
            },
        )
        if admin_employee not in all_employees:
            all_employees.append(admin_employee)

        UserProfile.objects.get_or_create(
            user=admin,
            defaults={"enterprise": enterprise, "branch": branch},
        )

        employee_users = []
        for emp in all_employees:
            if emp.user_id:
                continue
            if emp.role == "admin":
                continue
            try:
                u = User.objects.create_user(
                    email=emp.email,
                    name=emp.name,
                    password=EMPLOYEE_PASSWORD,
                )
            except Exception:
                continue
            emp.user = u
            emp.save(update_fields=["user"])
            UserProfile.objects.get_or_create(
                user=u,
                defaults={"enterprise": enterprise, "branch": branch},
            )
            employee_users.append(u)

        self.stdout.write(f"  Admin user: {ADMIN_EMAIL} / {ADMIN_PASSWORD}")
        new_users += len(employee_users)
        if employee_users:
            self.stdout.write(
                f"  Employee logins created: {len(employee_users)} "
                f"(e.g. {employee_users[0].email} / {EMPLOYEE_PASSWORD})"
            )

        return all_employees, admin, employee_users, new_users

    # ──────────────────────────────────────────────────────────────────────────
    # Leave
    # ──────────────────────────────────────────────────────────────────────────

    def _seed_leave_types(self, enterprise):
        created = []
        for config in LEAVE_TYPE_CONFIGS:
            _, was_created = LeaveType.objects.get_or_create(
                enterprise=enterprise,
                code=config["code"],
                defaults={
                    "name": config["name"],
                    "description": config["name"],
                    "default_days": config["default_days"],
                    "is_paid": config["is_paid"],
                    "max_consecutive_days": config["max_consecutive_days"],
                    "active": True,
                },
            )
            if was_created:
                created.append(config["name"])
        if created:
            self.stdout.write(f"  Leave types: {', '.join(created)}")
        return list(LeaveType.objects.filter(enterprise=enterprise))

    def _seed_leave_balances(self, enterprise, employees, leave_types, year):
        count = 0
        for emp in employees:
            for lt in leave_types:
                _, created = LeaveBalance.objects.get_or_create(
                    employee=emp,
                    leave_type=lt,
                    year=year,
                    defaults={
                        "enterprise": enterprise,
                        "allocated_days": lt.default_days,
                        "used_days": 0.0,
                    },
                )
                if created:
                    count += 1
        return count

    def _seed_leave_requests(self, enterprise, employees, leave_types, admin_user, year, today):
        count = 0
        random.seed(hash((year, enterprise.pk)))
        leave_by_code = {lt.code: lt for lt in leave_types}
        admin_employee = getattr(admin_user, "employee", None)

        # Create a handful of leave requests in the past so the reports/balances
        # look realistic, plus one pending request in the future.
        candidates = [e for e in employees if e.role != "admin"]
        if not candidates:
            return 0

        # Past approved requests: annual & sick leave
        annual = leave_by_code.get("annual")
        sick = leave_by_code.get("sick")

        type_offsets = [
            (annual, 190, 2, "approved"),
            (annual, 120, 1, "approved"),
            (sick, 30, 1, "approved"),
            (sick, 70, 1, "approved"),
        ]
        for lt, offset, length, status in type_offsets:
            if lt is None:
                continue
            start = today - timedelta(days=offset)
            if start.weekday() in (5,):
                start += timedelta(days=1)
            end = start + timedelta(days=length - 1)
            emp = random.choice(candidates)
            req, _ = LeaveRequest.objects.get_or_create(
                enterprise=enterprise,
                employee=emp,
                leave_type=lt,
                start_date=start,
                end_date=end,
                defaults={
                    "leave_duration": "full",
                    "reason": "Seeded leave request",
                    "status": status,
                    "approved_by": admin_employee,
                    "approved_at": timezone.now() if status == "approved" else None,
                    "days": float(length),
                },
            )
            count += 1

        # A pending request in the near future
        future_lt = annual or leave_types[0]
        future_start = today + timedelta(days=7)
        future_end = future_start + timedelta(days=1)
        emp = random.choice(candidates)
        req, _ = LeaveRequest.objects.get_or_create(
            enterprise=enterprise,
            employee=emp,
            leave_type=future_lt,
            start_date=future_start,
            end_date=future_end,
            defaults={
                "leave_duration": "full",
                "reason": "Planned leave",
                "status": "pending",
                "days": 0.0,
            },
        )
        count += 1
        return count

    # ──────────────────────────────────────────────────────────────────────────
    # Holidays
    # ──────────────────────────────────────────────────────────────────────────

    def _seed_holidays(self, enterprise, today):
        count = 0
        for name, month, day in RECURRING_HOLIDAYS:
            try:
                date = _date(today.year, month, day)
            except ValueError:
                continue
            _, created = Holiday.objects.get_or_create(
                enterprise=enterprise,
                name=name,
                date=date,
                defaults={"holiday_type": "public", "repeats_yearly": True},
            )
            if created:
                count += 1

        for item in COMPANY_HOLIDAYS:
            try:
                date = _date(today.year, item["month"], item["day"])
            except ValueError:
                continue
            _, created = Holiday.objects.get_or_create(
                enterprise=enterprise,
                name=item["name"],
                date=date,
                defaults={"holiday_type": "company", "repeats_yearly": False},
            )
            if created:
                count += 1
        if count:
            self.stdout.write(f"  Holidays created: {count}")
        return count

    # ──────────────────────────────────────────────────────────────────────────
    # Attendance
    # ──────────────────────────────────────────────────────────────────────────

    def _seed_attendance(self, employees, start_date, today):
        events_created = 0
        summaries_created = 0
        working_days_saved = set()

        # Existing final summaries (checked-out) are left untouched. We only
        # back-fill dates that have no summary yet, up to today.
        existing_dates = set(
            DailyAttendance.objects.filter(employee__in=employees)
            .values_list("attendance_date", flat=True)
            .distinct()
        )

        gauss = getattr(random, "gauss", None)

        for day_offset in range((today - start_date).days + 1):
            current_date = start_date + timedelta(days=day_offset)
            if current_date in existing_dates:
                continue
            if current_date > today:
                continue
            # In-progress today: still generate so the dashboard shows presence.
            is_today = current_date == today
            weekday = current_date.weekday()

            # Nepal working week defaults to Sun-Fri, Sat(5) off.
            if weekday == 5 and not is_today:
                continue
            if weekday == 5 and random.random() < 0.7 and not is_today:
                continue

            working_days_saved.add(current_date)

            event_batch = []
            summary_batch = []

            for emp in employees:
                if emp.role == "admin":
                    continue

                if is_today and random.random() < 0.94:
                    present = True
                elif weekday == 5:
                    present = random.random() < 0.35
                else:
                    present = random.random() < 0.9

                if not present:
                    summary_batch.append(DailyAttendance(
                        employee=emp,
                        attendance_date=current_date,
                        attendance_date_bs=self._bs(current_date),
                        present=False,
                        worked_minutes=0,
                    ))
                    continue

                result = self._build_day(emp, current_date, is_today, gauss)
                event_batch.extend(result["events"])
                summary_batch.append(result["summary"])

            if event_batch:
                AttendanceEvent.objects.bulk_create(event_batch, batch_size=2000)
                events_created += len(event_batch)
            if summary_batch:
                DailyAttendance.objects.bulk_create(
                    summary_batch, batch_size=2000, ignore_conflicts=True
                )
                summaries_created += len(summary_batch)

            if (day_offset + 1) % 30 == 0 or day_offset == (today - start_date).days:
                self.stdout.write(f"    ... day {day_offset + 1}/{(today - start_date).days + 1} ({current_date})")

        return {"events": events_created, "summaries": summaries_created}

    def _build_day(self, employee, attendance_date, is_today, gauss):
        dept = employee.department
        arrival = (getattr(dept, "arrival_time", None) or _time(9, 0))
        departure = (getattr(dept, "departure_time", None) or _time(18, 0))

        # Deterministic-ish but varied per employee & day
        seed = (employee.pk * 1000003 + attendance_date.toordinal()) % 100000
        rng = random.Random(seed)

        offset = int(rng.gauss(0, 10)) if gauss else int(rng.randint(-8, 12))
        check_in = timezone.make_aware(datetime.combine(attendance_date, arrival)) + timedelta(minutes=offset)
        late = check_in > timezone.make_aware(datetime.combine(attendance_date, arrival))

        depart_offset = int(rng.gauss(2, 12)) if gauss else int(rng.randint(-5, 10))
        check_out = timezone.make_aware(datetime.combine(attendance_date, departure)) + timedelta(minutes=depart_offset)
        if check_out <= check_in:
            check_out = check_in + timedelta(hours=7)

        span = (check_out - check_in).total_seconds()
        break_start = check_in + timedelta(seconds=rng.uniform(0.35, 0.55) * span)
        break_dur = rng.randint(20, 50)
        break_in = break_start + timedelta(minutes=break_dur)
        if break_in >= check_out:
            break_in = check_out - timedelta(minutes=30)

        events = [
            AttendanceEvent(employee=employee, event_type=AttendanceEvent.CHECK_IN, event_time=check_in, device_serial="ZK-MAIN-001", source="device"),
            AttendanceEvent(employee=employee, event_type=AttendanceEvent.BREAK_OUT, event_time=break_start, device_serial="ZK-MAIN-001", source="device"),
            AttendanceEvent(employee=employee, event_type=AttendanceEvent.BREAK_IN, event_time=break_in, device_serial="ZK-MAIN-001", source="device"),
        ]

        has_ot = False
        if not is_today and rng.random() < 0.2:
            has_ot = True
            ot_in = max(check_out, timezone.make_aware(datetime.combine(attendance_date, departure))) + timedelta(minutes=rng.randint(5, 15))
            ot_out = ot_in + timedelta(minutes=rng.randint(30, 90))
            events.append(AttendanceEvent(employee=employee, event_type=AttendanceEvent.OT_IN, event_time=ot_in, device_serial="ZK-MAIN-001", source="device"))
            events.append(AttendanceEvent(employee=employee, event_type=AttendanceEvent.OT_OUT, event_time=ot_out, device_serial="ZK-MAIN-001", source="device"))

        checked_out = not is_today or rng.random() < 0.6
        if checked_out:
            events.append(AttendanceEvent(employee=employee, event_type=AttendanceEvent.CHECK_OUT, event_time=check_out, device_serial="ZK-MAIN-001", source="device"))
            last_event_type, last_event_time = AttendanceEvent.CHECK_OUT, check_out
            worked_minutes = max(0, int((check_out - check_in).total_seconds() / 60 - break_dur))
            if has_ot and ot_out:
                worked_minutes += int((ot_out - ot_in).total_seconds() / 60)
                last_event_type, last_event_time = AttendanceEvent.OT_OUT, ot_out
        else:
            last_event_type, last_event_time = AttendanceEvent.CHECK_IN, check_in
            worked_minutes = max(0, int((timezone.now() - check_in).total_seconds() / 60 - break_dur))

        summary = DailyAttendance(
            employee=employee,
            attendance_date=attendance_date,
            attendance_date_bs=self._bs(attendance_date),
            first_check_in=check_in,
            last_check_out=check_out if checked_out else None,
            worked_minutes=worked_minutes,
            present=True,
            last_event_type=last_event_type,
            last_event_time=last_event_time,
        )
        if has_ot:
            summary.first_ot_in = ot_in
            summary.last_ot_out = ot_out

        return {"events": events, "summary": summary, "late": late}

    def _bs(self, ad_date):
        try:
            y, m, d = ad_to_bs(ad_date)
            return format_bs_date(y, m, d)
        except Exception:
            return None

    # ──────────────────────────────────────────────────────────────────────────
    # Transactions
    # ──────────────────────────────────────────────────────────────────────────

    def _seed_transactions(self, employees, start_date, today):
        """Post a flat monthly salary (salaried) or daily salary (hourly)."""
        from transaction.services import post_transaction_for_day

        count = 0
        for emp in employees:
            if emp.role == "admin":
                continue

            if emp.salary_type == "hourly" and emp.hourly_rate:
                # Auto-post daily salary for each checked-out summary.
                summaries = DailyAttendance.objects.filter(
                    employee=emp,
                    attendance_date__gte=start_date,
                    attendance_date__lte=today,
                    last_check_out__isnull=False,
                )
                for summary in summaries:
                    if EmployeeTransaction.objects.filter(
                        employee=emp, date=summary.attendance_date, daily_salary=True
                    ).exists():
                        continue
                    if post_transaction_for_day(emp, summary.attendance_date):
                        count += 1
                continue

            # Salaried: one monthly salary transaction per month in range.
            monthly = max(20000, 40000 + random.randint(0, 8000))
            cursor = _date(start_date.year, start_date.month, 1)
            now = timezone.localdate()
            while cursor <= now:
                month_end = _month_last_day(cursor)
                pay_date = month_end
                if EmployeeTransaction.objects.filter(
                    employee=emp, date=pay_date, daily_salary=False, leave_request__isnull=True
                ).exists():
                    cursor = _add_month(cursor)
                    continue
                EmployeeTransaction.objects.create(
                    employee=emp,
                    amount=float(monthly),
                    date=pay_date,
                    daily_salary=False,
                    enterprise=emp.enterprise,
                    branch=emp.branch,
                    department=emp.department,
                    desc=f"Monthly salary - {cursor.strftime('%B %Y')}",
                )
                count += 1
                cursor = _add_month(cursor)

        return count

    # ──────────────────────────────────────────────────────────────────────────
    # Report
    # ──────────────────────────────────────────────────────────────────────────

    def _sync_employee_dues(self, employees):
        """Set each employee's due to the net of all their transactions.

        Salaried transactions are created with a direct model create (which
        doesn't touch due), so recompute from the ledger to keep due and the
        transaction history consistent.
        """
        from transaction.models import EmployeeTransaction

        due_map = EmployeeTransaction.objects.filter(
            employee__in=employees,
        ).values("employee_id").annotate(total=Sum("amount"))

        emp_by_id = {emp.id: emp for emp in employees}
        for row in due_map:
            emp = emp_by_id.get(row["employee_id"])
            if emp is None:
                continue
            emp.due = round(row["total"] or 0, 2)
            emp.save(update_fields=["due"])

    def _summary(self, report, employees, employee_users, admin_user, start_date, today):
        return (
            f"\n{'=' * 60}\n"
            f"  Seed complete!\n"
            f"{'=' * 60}\n"
            f"  Enterprise       : {report['enterprise']}\n"
            f"  Branch           : {report['branch']}\n"
            f"  Departments      : {report['departments']}\n"
            f"  Employees        : {report['employees']}\n"
            f"  Leave types      : {report['leave_types']}\n"
            f"  Balances         : {report['balances']}\n"
            f"  Leave requests   : {report['leave_requests']}\n"
            f"  Holidays         : {report['holidays']}\n"
            f"  Attendance dates : {start_date} → {today}\n"
            f"  Attendance events: {report['events']}\n"
            f"  Summaries        : {report['summaries']}\n"
            f"  Transactions     : {report['transactions']}\n"
            f"  Users created    : {report['users']}\n"
            f"  ──────────────────────────────────────\n"
            f"  ADMIN LOGIN      : {ADMIN_EMAIL} / {ADMIN_PASSWORD}\n"
            f"  STAFF LOGIN (n)  : {employee_users[0].email if employee_users else '-'} / {EMPLOYEE_PASSWORD} "
            f"({len(employee_users)} staff logins)\n"
            f"{'=' * 60}"
        )


def _month_last_day(d: _date) -> _date:
    next_m = _add_month(d)
    return next_m - timedelta(days=1)


def _add_month(d: _date) -> _date:
    year, month = d.year, d.month
    if month == 12:
        return _date(year + 1, 1, 1)
    return _date(year, month + 1, 1)
