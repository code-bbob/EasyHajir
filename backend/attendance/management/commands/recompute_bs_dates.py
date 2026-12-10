from django.core.management.base import BaseCommand

from attendance.date_utils import ad_to_bs, format_bs_date
from attendance.models import DailyAttendance, Holiday


class Command(BaseCommand):
    help = 'Recompute stored BS dates (attendance_date_bs) from their AD dates using the current conversion table.'

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true', help='Only report how many rows would change.')

    def handle(self, *args, dry_run=False, **options):
        for model, ad_field in ((DailyAttendance, 'attendance_date'), (Holiday, 'date')):
            changed = []
            for obj in model.objects.only('pk', ad_field, 'attendance_date_bs').iterator():
                ad = getattr(obj, ad_field)
                if not ad:
                    continue
                correct = format_bs_date(*ad_to_bs(ad))
                if obj.attendance_date_bs != correct:
                    obj.attendance_date_bs = correct
                    changed.append(obj)
            if changed and not dry_run:
                model.objects.bulk_update(changed, ['attendance_date_bs'], batch_size=1000)
            verb = 'would update' if dry_run else 'updated'
            self.stdout.write(f'{model.__name__}: {verb} {len(changed)} rows')
