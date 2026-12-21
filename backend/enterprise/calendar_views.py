"""Holiday and working-day calendar endpoints for an enterprise."""
from __future__ import annotations

import logging
from datetime import datetime

from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.status import (
    HTTP_200_OK,
    HTTP_201_CREATED,
    HTTP_400_BAD_REQUEST,
    HTTP_403_FORBIDDEN,
    HTTP_404_NOT_FOUND,
)
from rest_framework.views import APIView

from attendance.models import Holiday
from attendance.date_utils import ad_to_bs, format_bs_date

from .permissions import IsAdminRole

logger = logging.getLogger(__name__)


def _resync_pay(enterprise, dates) -> dict | None:
    """Bring already-posted pay in line after a holiday change (see
    transaction.services.resync_posted_pay_for_dates). Never fails the
    holiday request itself."""
    from transaction.services import resync_posted_pay_for_dates

    try:
        return resync_posted_pay_for_dates(enterprise, dates)
    except Exception:
        logger.exception('Failed to re-sync posted pay after holiday change')
        return {'error': 'Holiday saved, but posted pay could not be updated automatically. Re-post payroll.'}


def _resolve_user_enterprise(user):
    if hasattr(user, 'employee') and user.employee and user.employee.enterprise:
        return user.employee.enterprise
    if hasattr(user, 'profile') and user.profile and user.profile.enterprise:
        return user.profile.enterprise
    return None


def _serialize_holiday(holiday) -> dict:
    return {
        'id': holiday.id,
        'name': holiday.name,
        'date': str(holiday.date),
        'date_bs': format_bs_date(*ad_to_bs(holiday.date)) if holiday.date else None,
        'holiday_type': holiday.holiday_type,
        'repeats_yearly': holiday.repeats_yearly,
        'created_at': holiday.created_at.isoformat() if holiday.created_at else None,
    }


def _parse_iso_date(value):
    """Accept 'YYYY-MM-DD' (AD) or 'YYYY-MM-DD' (BS) returning an AD date object."""
    if not value:
        return None
    value = str(value).strip()
    try:
        from attendance.date_utils import parse_nepali_date_string, bs_to_ad

        y, m, d = parse_nepali_date_string(value)
        # BS years run ~57 years ahead of AD (e.g. 2083 BS vs 2026 AD), so a
        # large year is treated as BS and converted to the real AD date.
        if y > 2060:
            return bs_to_ad(y, m, d)
        return datetime(y, m, d).date()
    except (TypeError, ValueError):
        try:
            return datetime.strptime(value, '%Y-%m-%d').date()
        except ValueError:
            return None


class HolidayListAPIView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        year = request.query_params.get('year')
        holidays = Holiday.objects.filter(enterprise=enterprise)
        if year:
            holidays = holidays.filter(date__year=int(year))
        return Response({'holidays': [_serialize_holiday(h) for h in holidays.order_by('-date')]})

    def post(self, request):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        name = request.data.get('name')
        raw_date = request.data.get('date')
        holiday_type = request.data.get('holiday_type', 'public')
        repeats_yearly = bool(request.data.get('repeats_yearly', False))

        if not name or not raw_date:
            return Response({'error': 'name and date are required'}, status=HTTP_400_BAD_REQUEST)

        holiday_date = _parse_iso_date(raw_date)
        if holiday_date is None:
            return Response({'error': 'Invalid date. Expected YYYY-MM-DD (AD or BS)'}, status=HTTP_400_BAD_REQUEST)

        if holiday_type not in ('public', 'company', 'optional'):
            holiday_type = 'public'

        holiday = Holiday.objects.create(
            enterprise=enterprise,
            name=name,
            date=holiday_date,
            holiday_type=holiday_type,
            repeats_yearly=repeats_yearly,
        )
        from transaction.services import holiday_affected_dates

        resync = _resync_pay(enterprise, holiday_affected_dates(holiday, enterprise))
        return Response({'holiday': _serialize_holiday(holiday), 'payroll_resync': resync}, status=HTTP_201_CREATED)


class HolidayDetailAPIView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]

    def _get_holiday(self, request, holiday_id):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return None, Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)
        holiday = Holiday.objects.filter(id=holiday_id, enterprise=enterprise).first()
        if holiday is None:
            return None, Response({'error': 'Holiday not found'}, status=HTTP_404_NOT_FOUND)
        return holiday, None

    def put(self, request, holiday_id):
        holiday, error = self._get_holiday(request, holiday_id)
        if error:
            return error
        from transaction.services import holiday_affected_dates

        before = holiday_affected_dates(holiday, holiday.enterprise)
        before_key = (holiday.date, holiday.repeats_yearly)

        name = request.data.get('name')
        raw_date = request.data.get('date')

        if name is not None:
            holiday.name = name
        if raw_date is not None:
            holiday_date = _parse_iso_date(raw_date)
            if holiday_date is None:
                return Response({'error': 'Invalid date. Expected YYYY-MM-DD (AD or BS)'}, status=HTTP_400_BAD_REQUEST)
            holiday.date = holiday_date
            holiday.attendance_date_bs = None
        if 'holiday_type' in request.data:
            holiday.holiday_type = request.data.get('holiday_type', 'public')
        if 'repeats_yearly' in request.data:
            holiday.repeats_yearly = bool(request.data.get('repeats_yearly', False))

        holiday.save()
        resync = None
        if (holiday.date, holiday.repeats_yearly) != before_key:  # a rename alone changes no pay
            resync = _resync_pay(holiday.enterprise, before | holiday_affected_dates(holiday, holiday.enterprise))
        return Response({'holiday': _serialize_holiday(holiday), 'payroll_resync': resync})

    def delete(self, request, holiday_id):
        holiday, error = self._get_holiday(request, holiday_id)
        if error:
            return error
        from transaction.services import holiday_affected_dates

        enterprise = holiday.enterprise
        dates = holiday_affected_dates(holiday, enterprise)
        holiday.delete()
        resync = _resync_pay(enterprise, dates)
        return Response(
            {'message': 'Holiday deleted successfully', 'payroll_resync': resync},
            status=HTTP_200_OK,
        )


class WorkingDaysAPIView(APIView):
    """Read or update working days for the enterprise or a department."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        from .models import Branch, Department
        from attendance.workcalendar import get_enterprise_working_days, get_department_working_days, get_branch_working_days

        branches = Branch.objects.filter(enterprise=enterprise)
        departments = Department.objects.filter(enterprise=enterprise)
        return Response({
            'enterprise_working_days': get_enterprise_working_days(enterprise),
            'branches': [
                {
                    'id': b.id,
                    'name': b.name,
                    'working_days': get_branch_working_days(b),
                }
                for b in branches.order_by('name')
            ],
            'departments': [
                {
                    'id': d.id,
                    'name': d.name,
                    'working_days': get_department_working_days(d),
                }
                for d in departments.order_by('name')
            ],
        })

    def post(self, request):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=HTTP_403_FORBIDDEN)

        working_days = request.data.get('working_days')
        department_id = request.data.get('department_id')
        branch_id = request.data.get('branch_id')

        if working_days in (None, ''):
            return Response({'error': 'working_days is required'}, status=HTTP_400_BAD_REQUEST)
        if not isinstance(working_days, (list, tuple)):
            return Response({'error': 'working_days must be a list of weekday ints (Mon=0..Sun=6)'}, status=HTTP_400_BAD_REQUEST)
        try:
            parsed_days = [int(day) for day in working_days]
        except (TypeError, ValueError):
            return Response({'error': 'working_days must be a list of weekday ints (Mon=0..Sun=6)'}, status=HTTP_400_BAD_REQUEST)
        if not all(0 <= day <= 6 for day in parsed_days):
            return Response({'error': 'working_days entries must be between 0 and 6'}, status=HTTP_400_BAD_REQUEST)

        if branch_id:
            from .models import Branch

            branch = Branch.objects.filter(id=branch_id, enterprise=enterprise).first()
            if branch is None:
                return Response({'error': 'Branch not found for your enterprise'}, status=HTTP_404_NOT_FOUND)
            branch.working_days = sorted(parsed_days)
            branch.save(update_fields=['working_days'])
            return Response({'message': 'Branch working days updated', 'branch_id': branch.id})
        if department_id:
            from .models import Department

            department = Department.objects.filter(id=department_id, enterprise=enterprise).first()
            if department is None:
                return Response({'error': 'Department not found for your enterprise'}, status=HTTP_404_NOT_FOUND)
            department.working_days = sorted(parsed_days)
            department.save(update_fields=['working_days'])
            return Response({'message': 'Department working days updated', 'department_id': department.id})
        else:
            enterprise.working_days = sorted(parsed_days)
            enterprise.save(update_fields=['working_days'])
            return Response({'message': 'Enterprise working days updated'})
