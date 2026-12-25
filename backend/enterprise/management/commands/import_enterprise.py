"""Copy one enterprise out of an EziHR ``dumpdata`` JSON file into this database.

    python manage.py import_enterprise dump.json --list
    python manage.py import_enterprise dump.json --enterprise "Top Shop" --dry-run
    python manage.py import_enterprise dump.json --enterprise "Top Shop"

Rows get new primary keys, so nothing already here is overwritten. Everything
runs in one transaction: it is either fully imported or not at all.
"""
import json
import sys
from collections import Counter, defaultdict
from contextlib import contextmanager

from django.apps import apps
from django.core.exceptions import FieldDoesNotExist
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

from attendance.date_utils import ad_to_bs, format_bs_date
from attendance.models import AttendanceEvent, DailyAttendance
from device.models import BiometricDevice, DeviceCommand, EmployeeBiometricMapping
from enterprise.models import Branch, Department, Employee, Enterprise
from userauth.models import User, UserProfile

IMPORTED_MODELS = [
    Enterprise, Branch, Department, User, UserProfile, Employee, BiometricDevice,
    EmployeeBiometricMapping, DeviceCommand, AttendanceEvent, DailyAttendance,
]

# Fields EziHR has and EasyHajir does not. Any other unknown field is an error,
# so a future schema change cannot silently lose data.
DROPPED_FIELDS = {
    Department: {'branch'},
    Employee: {'is_active'},
    User: {'groups', 'user_permissions'},
}


@contextmanager
def original_timestamps():
    """Stop auto_now/auto_now_add from replacing the dump's timestamps."""
    saved = []
    for model in IMPORTED_MODELS:
        for field in model._meta.local_fields:
            if getattr(field, 'auto_now', False) or getattr(field, 'auto_now_add', False):
                saved.append((field, field.auto_now, field.auto_now_add))
                field.auto_now = field.auto_now_add = False
    try:
        yield
    finally:
        for field, auto_now, auto_now_add in saved:
            field.auto_now, field.auto_now_add = auto_now, auto_now_add


def table_counts():
    return {m: m._base_manager.count() for m in apps.get_models() if m._meta.managed}


class Command(BaseCommand):
    help = 'Import a single enterprise from an EziHR dumpdata JSON file, leaving existing data untouched.'

    def add_arguments(self, parser):
        parser.add_argument('dump', help='Path to the EziHR dumpdata JSON file, or - for stdin.')
        parser.add_argument('--list', action='store_true', help='List the enterprises in the dump and exit.')
        parser.add_argument('--enterprise', help='Enterprise name (case-insensitive) or its id in the dump.')
        parser.add_argument('--dry-run', action='store_true', help='Do the whole import, then roll it back.')
        parser.add_argument(
            '--inactive', choices=['skip', 'include'],
            help='EasyHajir has no inactive flag: skip inactive employees (and their history) '
                 'or include them as normal employees. Required only if there are any.',
        )

    def handle(self, *args, **options):
        self.load(options['dump'])
        if options['list']:
            return self.list_enterprises()
        if not options['enterprise']:
            raise CommandError('Give --enterprise NAME_OR_ID, or --list to see the choices.')

        source_id = self.find_enterprise(options['enterprise'])
        with transaction.atomic(), original_timestamps():
            # One fixed snapshot, so punches arriving meanwhile don't skew the checks.
            with connection.cursor() as cursor:
                cursor.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
            before = table_counts()
            self.created = Counter()
            self.imported = {}
            self.run_import(source_id, options['inactive'])
            for model, count in table_counts().items():
                if count != before[model] + self.created[model]:
                    raise CommandError(f'{model.__name__}: unexpected row count, rolled back.')
            self.verify()
            if options['dry_run']:
                transaction.set_rollback(True)

        for model in IMPORTED_MODELS:
            self.stdout.write(f'  {model.__name__:<26}{self.created[model]:>7}')
        if options['dry_run']:
            self.stdout.write(self.style.WARNING('Dry run: rolled back, nothing was saved.'))
        else:
            self.stdout.write(self.style.SUCCESS('Imported.'))

    # --- reading the dump -------------------------------------------------

    def load(self, path):
        try:
            if path == '-':
                objects = json.load(sys.stdin.buffer)
            else:
                with open(path, encoding='utf-8') as fh:
                    objects = json.load(fh)
        except (OSError, ValueError) as exc:
            raise CommandError(f'Cannot read {path}: {exc}')
        self.source = defaultdict(dict)
        for obj in objects:
            self.source[obj['model']][obj['pk']] = obj['fields']

    def rows(self, model, **where):
        """Dump rows of ``model`` in pk order whose field is in the given ids."""
        return {
            pk: f for pk, f in sorted(self.source[model._meta.label_lower].items())
            if all(f[name] in ids for name, ids in where.items())
        }

    def list_enterprises(self):
        for pk, fields in self.rows(Enterprise).items():
            employees = self.rows(Employee, enterprise={pk})
            inactive = sum(not e.get('is_active', True) for e in employees.values())
            events = len(self.rows(AttendanceEvent, employee=employees))
            here = ' [already in EasyHajir]' if self.existing(fields['name']) else ''
            self.stdout.write(
                f"{pk}: {fields['name']} - {len(employees)} employees "
                f'({inactive} inactive), {events} punches{here}'
            )

    @staticmethod
    def existing(name):
        return Enterprise.objects.filter(name__iexact=name.strip()).exists()

    def find_enterprise(self, wanted):
        matches = [
            pk for pk, f in self.rows(Enterprise).items()
            if str(pk) == wanted or f['name'].strip().lower() == wanted.strip().lower()
        ]
        if len(matches) != 1:
            raise CommandError(f'{len(matches)} enterprises in the dump match "{wanted}". Use --list and pass the id.')
        return matches[0]

    # --- writing ----------------------------------------------------------

    def build(self, model, fields, pk=None, **overrides):
        values = {}
        for name, value in fields.items():
            if name in overrides or name in DROPPED_FIELDS.get(model, ()):
                continue
            try:
                field = model._meta.get_field(name)
            except FieldDoesNotExist:
                raise CommandError(f'{model.__name__}.{name} is in the dump but not in EasyHajir.')
            if field.is_relation:
                raise CommandError(f'{model.__name__}.{name} was not remapped.')
            values[name] = field.to_python(value)
        if pk is not None:
            values['pk'] = pk
        return model(**values, **overrides)

    def create(self, model, objects):
        """Insert ``{source pk: instance}`` and return it with new pks set."""
        model.objects.bulk_create(objects.values(), batch_size=2000)
        self.created[model] += len(objects)
        self.imported[model] = list(objects.values())
        return objects

    def verify(self):
        """Read every imported row back and compare all its fields before committing."""
        for model, objects in self.imported.items():
            fields = [f.attname for f in model._meta.concrete_fields]
            stored = {str(row['pk']): row for row in
                      model.objects.filter(pk__in=[o.pk for o in objects]).values('pk', *fields)}
            for obj in objects:
                row = stored.get(str(obj.pk))
                if row is None:
                    raise CommandError(f'{model.__name__} {obj.pk} was not stored; rolled back.')
                for name in fields:
                    want, got = getattr(obj, name), row[name]
                    if want != got and str(want) != str(got):
                        raise CommandError(f'{model.__name__} {obj.pk}.{name} differs from the dump; rolled back.')
        self.stdout.write('Verified: every imported row matches the dump.')

    def run_import(self, source_id, inactive):
        source = self.rows(Enterprise)[source_id]
        if self.existing(source['name']):
            raise CommandError(f'"{source["name"]}" already exists in EasyHajir; refusing to import it twice.')
        self.stdout.write(f'Importing "{source["name"]}"')

        employee_rows = self.rows(Employee, enterprise={source_id})
        inactive_rows = {pk: f for pk, f in employee_rows.items() if not f.get('is_active', True)}
        if inactive_rows:
            names = ', '.join(f['name'] for f in inactive_rows.values())
            if inactive is None:
                raise CommandError(f'Inactive employees: {names}. Choose --inactive skip or --inactive include.')
            self.stdout.write(f'Inactive employees ({inactive}): {names}')
            if inactive == 'skip':
                employee_rows = {pk: f for pk, f in employee_rows.items() if pk not in inactive_rows}
        if any(f.get('avatar') for f in employee_rows.values()):
            self.stdout.write(self.style.WARNING('Avatar files are not in the dump; copy them from EziHR media.'))

        enterprise = self.create(Enterprise, {source_id: self.build(Enterprise, source)})[source_id]
        branches = self.create(Branch, {
            pk: self.build(Branch, f, enterprise=enterprise)
            for pk, f in self.rows(Branch, enterprise={source_id}).items()
        })

        department_rows = self.rows(Department, enterprise={source_id})
        repeated = [n for n, c in Counter(f['name'] for f in department_rows.values()).items() if c > 1]
        if repeated:
            raise CommandError(f'Departments repeated across branches, which EasyHajir does not allow: {repeated}')
        departments = self.create(Department, {
            pk: self.build(Department, f, enterprise=enterprise) for pk, f in department_rows.items()
        })

        skipped_users = {f['user'] for pk, f in inactive_rows.items() if pk not in employee_rows}
        profile_rows = {
            pk: f for pk, f in self.rows(UserProfile, enterprise={source_id}).items()
            if f['user'] not in skipped_users
        }
        users = self.import_users(
            {f['user'] for f in employee_rows.values() if f['user']} | {f['user'] for f in profile_rows.values()}
        )
        self.create(UserProfile, {
            pk: self.build(UserProfile, f, user=users[f['user']], enterprise=enterprise, branch=branches[f['branch']])
            for pk, f in profile_rows.items()
        })

        employees = self.create(Employee, {
            pk: self.build(
                Employee, f,
                enterprise=enterprise,
                branch=branches[f['branch']] if f['branch'] else None,
                department=departments[f['department']] if f['department'] else None,
                user=users[f['user']] if f['user'] else None,
                due=0.0,
            )
            for pk, f in employee_rows.items()
        })

        devices = self.import_devices(source_id, enterprise, branches)
        self.create(EmployeeBiometricMapping, {
            pk: self.build(EmployeeBiometricMapping, f, employee=employees[f['employee']], device=devices[f['device']])
            for pk, f in self.rows(EmployeeBiometricMapping, employee=employees, device=devices).items()
        })
        self.create(DeviceCommand, {
            pk: self.build(DeviceCommand, f, device=devices[f['device']])
            for pk, f in self.rows(DeviceCommand, device=devices).items()
        })

        self.create(AttendanceEvent, {
            pk: self.build(AttendanceEvent, f, employee=employees[f['employee']])
            for pk, f in self.rows(AttendanceEvent, employee=employees).items()
        })
        days = {
            pk: self.build(DailyAttendance, f, employee=employees[f['employee']])
            for pk, f in self.rows(DailyAttendance, employee=employees).items()
        }
        for day in days.values():
            # EziHR used a different BS calendar table, so its BS dates can be off.
            day.attendance_date_bs = format_bs_date(*ad_to_bs(day.attendance_date))
        self.create(DailyAttendance, days)

    def import_users(self, user_ids):
        """Keep UUIDs and password hashes, so people log in exactly as before."""
        users = {}
        for pk, fields in self.rows(User).items():
            if pk not in user_ids:
                continue
            if fields['is_superuser'] or fields['is_staff'] or fields['groups'] or fields['user_permissions']:
                raise CommandError(f'{fields["email"]} has staff/superuser rights or permissions; not importing it.')
            if User.objects.filter(pk=pk).exists() or User.objects.filter(email__iexact=fields['email']).exists():
                raise CommandError(f'User {fields["email"]} already exists in EasyHajir.')
            users[pk] = self.build(User, fields, pk=pk)
        return self.create(User, users)

    def import_devices(self, source_id, enterprise, branches):
        devices, new = {}, {}
        for pk, fields in self.rows(BiometricDevice, enterprise={source_id}).items():
            branch = branches[fields['branch']] if fields['branch'] else None
            current = BiometricDevice.objects.filter(serial_number=fields['serial_number']).first()
            if current is None:
                devices[pk] = new[pk] = self.build(BiometricDevice, fields, enterprise=enterprise, branch=branch)
            elif current.enterprise_id is None:
                # Devices that contact the server register themselves unassigned.
                current.enterprise, current.branch, current.name = enterprise, branch, fields['name']
                current.save(update_fields=['enterprise', 'branch', 'name'])
                devices[pk] = current
                self.stdout.write(f'Device {current.serial_number} was here unassigned; assigned it.')
            else:
                raise CommandError(f'Device {current.serial_number} already belongs to {current.enterprise}.')
        self.create(BiometricDevice, new)
        return devices
