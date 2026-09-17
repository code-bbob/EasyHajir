from django.core.management.base import BaseCommand
from django.utils import timezone

from enterprise.models import Enterprise
from transaction.services import post_monthly_absence_salary_for_enterprise


def _previous_month(today):
    year = today.year
    month = today.month - 1
    if month == 0:
        month = 12
        year -= 1
    return year, month


class Command(BaseCommand):
    help = 'Post monthly absence-deduction salary transactions for eligible (non-hourly) employees.'

    def add_arguments(self, parser):
        parser.add_argument('--enterprise', type=int, default=None, help='Enterprise id. Defaults to all enterprises.')
        parser.add_argument('--year', type=int, default=None, help='Year (AD or BS). Defaults to the previous month.')
        parser.add_argument('--month', type=int, default=None, help='Month (1-12). Defaults to the previous month.')
        parser.add_argument('--employee', type=int, default=None, help='Restrict to a single employee id.')
        parser.add_argument('--date-format', choices=['ad', 'bs'], default='ad', help='Calendar format (default: ad).')
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Print what would be posted without writing any transactions.',
        )

    def handle(self, *args, **options):
        today = timezone.localdate()
        year = options.get('year')
        month = options.get('month')
        date_format = options.get('date_format', 'ad')

        if year is None or month is None:
            prev_year, prev_month = _previous_month(today)
            year = year if year is not None else prev_year
            month = month if month is not None else prev_month

        if month < 1 or month > 12:
            self.stderr.write(self.style.ERROR(f'Invalid month: {month}'))
            return

        enterprises = Enterprise.objects.all()
        if options.get('enterprise'):
            enterprises = enterprises.filter(id=options['enterprise'])

        if options['dry_run']:
            self.stdout.write(self.style.WARNING(
                f'DRY RUN: would process {enterprises.count()} enterprise(s) for '
                f'{year}-{month:02d} ({date_format.upper()}), no writes.'
            ))
            return

        total = 0
        for enterprise in enterprises:
            self.stdout.write(self.style.MIGRATE_HEADING(
                f'Posting absence deductions for {enterprise.name} ({year}-{month:02d} {date_format.upper()})...'
            ))
            summary = post_monthly_absence_salary_for_enterprise(
                enterprise, year, month, date_format=date_format,
                employee_id=options.get('employee'),
            )
            total += summary['processed_employees']
            for res in summary['results']:
                if res['deduction_amount'] < 0:
                    self.stdout.write(
                        f"  - {res['employee_name']}: {res['absent_days']} absent day(s) "
                        f"→ Rs. {abs(res['deduction_amount']):,.2f} deduction"
                    )
                else:
                    self.stdout.write(
                        f"  - {res['employee_name']}: full attendance, no deduction"
                    )

        self.stdout.write(self.style.SUCCESS(
            f'Done. Processed {total} employee(s) across {enterprises.count()} enterprise(s).'
        ))
