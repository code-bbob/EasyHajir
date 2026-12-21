from __future__ import annotations

from datetime import datetime, date, timedelta
from django.http import HttpRequest, HttpResponse
from django.utils import timezone
from django.core.cache import cache
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework.exceptions import UnsupportedMediaType
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated, AllowAny
from rest_framework.parsers import BaseParser, MultiPartParser, FormParser, JSONParser
from django.http import StreamingHttpResponse
import json
from .ssm import subscribe, unsubscribe
from enterprise.permissions import IsAdminRole

from .services import (
    build_dashboard_rows,
    build_dashboard_stats,
    build_dashboard_rows_for_employees,
    build_dashboard_stats_fast,
    get_filtered_employees_queryset,
    infer_next_event_code,
    parse_device_timestamp,
    parse_event_code,
    register_biometric_device,
    record_device_event,
    delete_attendance_event,
    resolve_employee,
    get_late_arrivals,
    get_early_departures,
    get_top_contributors,
    _live_worked_minutes,
)
from .serializers import DailyAttendanceSerializer
from .models import DailyAttendance, AttendanceEvent
from enterprise.models import Employee, Enterprise, Branch, Department
import calendar
from rest_framework import status
import logging

# Get an instance of a logger
logger = logging.getLogger(__name__)


class DefaultPagination(PageNumberPagination):
    page_size = 50
    page_size_query_param = None
    max_page_size = 50


def _resolve_user_enterprise(user):
    if hasattr(user, 'employee') and user.employee and user.employee.enterprise:
        return user.employee.enterprise
    if hasattr(user, 'profile') and user.profile and user.profile.enterprise:
        return user.profile.enterprise
    return None


def _parse_optional_int(value):
    if value in (None, ''):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _dt_iso(value):
    try:
        return value.isoformat() if value is not None else None
    except Exception:
        return None


def _format_ad_bs(a_date):
    """Return tuple (ad_str, bs_str) for a date object."""
    try:
        ad = str(a_date)
    except Exception:
        ad = None
    try:
        from .date_utils import ad_to_bs, format_bs_date

        y, m, d = ad_to_bs(a_date)
        bs = format_bs_date(y, m, d)
    except Exception:
        bs = None
    return ad, bs


def _late_seconds_for(record):
    """Late seconds for a DailyAttendance record vs its employee schedule.

    Cheap in-memory equivalent of DailyAttendanceSerializer.get_late_seconds,
    intended for use in report loops where constructing a full serializer per
    record is wasteful.
    """
    if record is None or not record.first_check_in:
        return 0
    from datetime import time as _time

    employee = getattr(record, 'employee', None)
    arrival_time = getattr(employee, 'arrival_time', None) if employee else None
    department = getattr(employee, 'department', None) if employee else None
    if arrival_time is None and department:
        arrival_time = getattr(department, 'arrival_time', None)
    if arrival_time is None:
        arrival_time = _time(hour=9, minute=0)

    from datetime import datetime as _dt

    arrival_dt = _dt.combine(record.attendance_date, arrival_time)
    if timezone.is_naive(arrival_dt):
        arrival_dt = timezone.make_aware(arrival_dt, timezone.get_current_timezone())
    if record.first_check_in <= arrival_dt:
        return 0
    return int((record.first_check_in - arrival_dt).total_seconds())


def _get_requested_date_format(request: HttpRequest) -> str | None:
    """Return the date format the frontend indicated for the request.

    Returns 'bs' if the frontend sent `dateFormat=bs` (or `date_format=bs`),
    'ad' if the frontend provided a date but did not declare BS, or None if
    no date-related parameter was supplied.
    """
    df = request.query_params.get('dateFormat') or request.query_params.get('date_format')
    if df:
        return str(df).lower()

    # If a date filter was provided but no format flag, assume AD
    if any(k in request.query_params for k in ('attendance_date', 'start_date', 'end_date', 'year', 'month')):
        return 'ad'
    return None


def _serialize_employee_min(employee):
    if employee is None:
        return None
    return {
        'id': employee.id,
        'employee_code': employee.employee_code,
        'name': employee.name,
    }


def _serialize_summary_min(summary):
    if summary is None:
        return None

    worked_minutes = int(summary.worked_minutes or 0)
    return {
        'id': summary.id,
        'employee': summary.employee_id,
        'attendance_date': str(summary.attendance_date),
        'attendance_date_ad': getattr(summary, 'attendance_date_ad', str(summary.attendance_date)),
        'attendance_date_bs': str(getattr(summary, 'attendance_date_bs', None)) if getattr(summary, 'attendance_date_bs', None) else None,
        'first_check_in': _dt_iso(summary.first_check_in),
        'last_check_out': _dt_iso(summary.last_check_out),
        'worked_minutes': worked_minutes,
        'worked_hours': round(worked_minutes / 60, 2),
        'present': bool(summary.present),
        'last_event_type': summary.last_event_type,
        'last_event_time': _dt_iso(summary.last_event_time),
    }


def _serialize_attendance_row(row):
    employee = row.get('employee')
    summary = row.get('summary')
    emp_data = _serialize_employee_min(employee)
    summary_data = _serialize_summary_min(summary)

    return {
        'employee': emp_data,
        'present': bool(row.get('present', False)),
        'leave': row.get('leave'),
        'check_in': _dt_iso(row.get('check_in')),
        'check_out': _dt_iso(row.get('check_out')),
        'break_sessions': [
            {
                'break_out': _dt_iso(session.get('break_out')),
                'break_in': _dt_iso(session.get('break_in')),
            }
            for session in (row.get('break_sessions') or [])
        ],
        'ot_in': _dt_iso(row.get('ot_in')),
        'ot_out': _dt_iso(row.get('ot_out')),
        'worked_minutes': _live_worked_minutes(summary, row.get('break_sessions')),
        'summary': summary_data,
        'late_seconds': int(summary_data.get('late_seconds') or 0) if isinstance(summary_data, dict) else 0,
        'early_seconds': int(summary_data.get('early_seconds') or 0) if isinstance(summary_data, dict) else 0,
        'late_duration': summary_data.get('late_duration') if isinstance(summary_data, dict) else None,
        'early_duration': summary_data.get('early_duration') if isinstance(summary_data, dict) else None,
        'scheduled_arrival': summary_data.get('scheduled_arrival') if isinstance(summary_data, dict) else None,
        'scheduled_departure': summary_data.get('scheduled_departure') if isinstance(summary_data, dict) else None,
    }


def _day_info_for_enterprise(enterprise, a_date):
    """Return working-day classification for a single date at enterprise level."""
    from .workcalendar import is_working_day_for_enterprise, holiday_for

    holiday = holiday_for(enterprise, a_date) if enterprise is not None else None
    return {
        'is_working_day': is_working_day_for_enterprise(enterprise, a_date),
        'holiday': holiday.name if holiday else None,
    }


class DashboardAPIView(APIView):
    """API endpoint for attendance dashboard data

    Notes:
    - Requires authentication. Admins (is_staff) can see the full dashboard.
    - ``attendance_date`` (+ ``date_format`` 'ad'|'bs') selects the day; rows,
      stats and day_info all describe that day. Defaults to today.
    """
    permission_classes = [IsAuthenticated, IsAdminRole]
    pagination_class = DefaultPagination

    def get(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        branch_id = _parse_optional_int(request.query_params.get('branch_id'))
        department_id = _parse_optional_int(request.query_params.get('department_id'))

        if request.query_params.get('branch_id') and branch_id is None:
            return Response({'error': 'Invalid branch_id'}, status=400)
        if request.query_params.get('department_id') and department_id is None:
            return Response({'error': 'Invalid department_id'}, status=400)

        if branch_id and not Branch.objects.filter(id=branch_id, enterprise=enterprise).exists():
            return Response({'error': 'Branch not found for your enterprise'}, status=404)
        if department_id and not Department.objects.filter(id=department_id, enterprise=enterprise).exists():
            return Response({'error': 'Department not found for your enterprise'}, status=404)

        attendance_date = _parse_date_param(
            request.query_params.get('attendance_date'),
            date_format=request.query_params.get('date_format'),
        )
        if request.query_params.get('attendance_date') and attendance_date is None:
            return Response({'error': 'Invalid attendance_date'}, status=400)
        attendance_date = attendance_date or timezone.localdate()

        paginator = self.pagination_class()
        employees = get_filtered_employees_queryset(
            branch_id=branch_id,
            department_id=department_id,
            enterprise_id=enterprise.id,
        ).select_related('enterprise', 'branch', 'department', 'user')
        page_employees = paginator.paginate_queryset(employees, request, view=self)
        page_rows = build_dashboard_rows_for_employees(
            page_employees,
            attendance_date=attendance_date,
        )
        serialized_rows = [_serialize_attendance_row(row) for row in page_rows]
        day_info = _day_info_for_enterprise(enterprise, attendance_date)
        return Response({
            'attendance_rows': serialized_rows,
            'attendance_date': str(attendance_date),
            'attendance_date_ad': _format_ad_bs(attendance_date)[0],
            'attendance_date_bs': _format_ad_bs(attendance_date)[1],
            'day_info': day_info,
            'stats': build_dashboard_stats_fast(
                attendance_date=attendance_date,
                branch_id=branch_id,
                department_id=department_id,
                enterprise_id=enterprise.id,
            ),
            'pagination': {
                'count': paginator.page.paginator.count,
                'next': paginator.get_next_link(),
                'previous': paginator.get_previous_link(),
                'page': paginator.page.number,
                'page_size': self.pagination_class.page_size,
            },
        })


class AttendanceRowsAPIView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]
    pagination_class = DefaultPagination

    def get(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        branch_id = _parse_optional_int(request.query_params.get('branch_id'))
        department_id = _parse_optional_int(request.query_params.get('department_id'))

        if request.query_params.get('branch_id') and branch_id is None:
            return Response({'error': 'Invalid branch_id'}, status=400)
        if request.query_params.get('department_id') and department_id is None:
            return Response({'error': 'Invalid department_id'}, status=400)

        if branch_id and not Branch.objects.filter(id=branch_id, enterprise=enterprise).exists():
            return Response({'error': 'Branch not found for your enterprise'}, status=404)
        if department_id and not Department.objects.filter(id=department_id, enterprise=enterprise).exists():
            return Response({'error': 'Department not found for your enterprise'}, status=404)

        date_format = request.query_params.get('date_format')
        attendance_date = _parse_date_param(
            request.query_params.get('attendance_date'),
            date_format=date_format,
        ) or timezone.localdate()

        paginator = self.pagination_class()
        employees = get_filtered_employees_queryset(
            branch_id=branch_id,
            department_id=department_id,
            enterprise_id=enterprise.id,
        ).select_related('enterprise', 'branch', 'department', 'user')
        page_employees = paginator.paginate_queryset(employees, request, view=self)
        page_rows = build_dashboard_rows_for_employees(
            page_employees,
            attendance_date=attendance_date,
        )
        serialized_rows = [_serialize_attendance_row(row) for row in page_rows]
        day_info = _day_info_for_enterprise(enterprise, attendance_date)

        return Response({
            'attendance_rows': serialized_rows,
            'attendance_date': str(attendance_date),
            'attendance_date_ad': _format_ad_bs(attendance_date)[0],
            'attendance_date_bs': _format_ad_bs(attendance_date)[1],
            'day_info': day_info,
            'count': paginator.page.paginator.count,
            'pagination': {
                'next': paginator.get_next_link(),
                'previous': paginator.get_previous_link(),
                'page': paginator.page.number,
                'page_size': self.pagination_class.page_size,
            },
        })


class DashboardStatsAPIView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        branch_id = _parse_optional_int(request.query_params.get('branch_id'))
        department_id = _parse_optional_int(request.query_params.get('department_id'))

        if request.query_params.get('branch_id') and branch_id is None:
            return Response({'error': 'Invalid branch_id'}, status=400)
        if request.query_params.get('department_id') and department_id is None:
            return Response({'error': 'Invalid department_id'}, status=400)

        if branch_id and not Branch.objects.filter(id=branch_id, enterprise=enterprise).exists():
            return Response({'error': 'Branch not found for your enterprise'}, status=404)
        if department_id and not Department.objects.filter(id=department_id, enterprise=enterprise).exists():
            return Response({'error': 'Department not found for your enterprise'}, status=404)

        date_format = request.query_params.get('date_format')
        attendance_date = _parse_date_param(
            request.query_params.get('attendance_date'),
            date_format=date_format,
        ) or timezone.localdate()

        stats = build_dashboard_stats_fast(
            attendance_date=attendance_date,
            branch_id=branch_id,
            department_id=department_id,
            enterprise_id=enterprise.id,
        )
        return Response({
            'attendance_date': str(attendance_date),
            'attendance_date_ad': _format_ad_bs(attendance_date)[0],
            'attendance_date_bs': _format_ad_bs(attendance_date)[1],
            'stats': stats,
        })


class TopContributorsAPIView(APIView):
    """Top present employees by worked minutes for the Top Contributions chart.

    Query params:
    - limit: max rows to return (default 10, capped at 25)
    - attendance_date: Date to check (default today)
    - branch_id: Filter by branch ID (optional)
    - department_id: Filter by department ID (optional)
    """
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        date_format = request.query_params.get('dateFormat') or request.query_params.get('date_format')
        attendance_date = _parse_date_param(request.query_params.get('attendance_date'), date_format=date_format)

        branch_id = _parse_optional_int(request.query_params.get('branch_id'))
        department_id = _parse_optional_int(request.query_params.get('department_id'))

        if request.query_params.get('branch_id') and branch_id is None:
            return Response({'error': 'Invalid branch_id'}, status=400)
        if request.query_params.get('department_id') and department_id is None:
            return Response({'error': 'Invalid department_id'}, status=400)
        if branch_id and not Branch.objects.filter(id=branch_id, enterprise=enterprise).exists():
            return Response({'error': 'Branch not found for your enterprise'}, status=404)
        if department_id and not Department.objects.filter(id=department_id, enterprise=enterprise).exists():
            return Response({'error': 'Department not found for your enterprise'}, status=404)

        try:
            limit = min(max(int(request.query_params.get('limit', 10)), 1), 25)
        except (TypeError, ValueError):
            limit = 10

        top_contributors = get_top_contributors(
            attendance_date=attendance_date,
            branch_id=branch_id,
            department_id=department_id,
            enterprise_id=enterprise.id,
            limit=limit,
        )

        resolved_date = attendance_date or timezone.localdate()
        return Response({
            'top_contributors': top_contributors,
            'attendance_date': str(resolved_date),
            'attendance_date_ad': _format_ad_bs(resolved_date)[0],
            'attendance_date_bs': _format_ad_bs(resolved_date)[1],
            'limit': limit,
        })


class HierarchicalDashboardAPIView(APIView):
    """Enterprise-level hierarchical dashboard with drill-down by branch and department"""
    permission_classes = [IsAuthenticated, IsAdminRole]
    pagination_class = DefaultPagination

    def get(self, request: HttpRequest):
        enterprise = self._get_user_enterprise(request)
        if not enterprise:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        attendance_date = timezone.localdate()
        cache_key = f'hierarchical_dashboard:{enterprise.id}:{attendance_date.isoformat()}'
        cached_payload = cache.get(cache_key)
        if cached_payload is not None:
            return Response(cached_payload)

        dashboard_context = self._build_dashboard_context(enterprise, attendance_date)

        response_payload = {
            'enterprise': self._build_enterprise_view(enterprise, attendance_date, dashboard_context),
            'attendance_date': str(attendance_date),
            'attendance_date_ad': _format_ad_bs(attendance_date)[0],
            'attendance_date_bs': _format_ad_bs(attendance_date)[1],
        }
        cache.set(cache_key, response_payload, timeout=15)
        return Response(response_payload)

    def _get_user_enterprise(self, request):
        return _resolve_user_enterprise(request.user)

    def _build_dashboard_context(self, enterprise, attendance_date):
        employees = list(
            Employee.objects.filter(enterprise=enterprise)
            .select_related('enterprise', 'branch', 'department', 'user')
            .order_by('name', 'employee_code')
        )

        summaries = {
            summary.employee_id: summary
            for summary in DailyAttendance.objects.filter(
                attendance_date=attendance_date,
                employee__enterprise=enterprise,
            ).select_related('employee', 'employee__department')
        }

        rows = []
        rows_by_branch = {}
        rows_by_department = {}

        for employee in employees:
            summary = summaries.get(employee.id)
            has_attendance = bool(
                summary
                and (
                    summary.first_check_in is not None
                    or summary.last_check_out is not None
                    or summary.last_event_time is not None
                )
            )
            row = {
                'employee': employee,
                'present': has_attendance,
                'check_in': summary.first_check_in if summary else None,
                'check_out': summary.last_check_out if summary else None,
                'break_out': None,
                'break_in': None,
                'ot_in': summary.first_ot_in if summary else None,
                'ot_out': summary.last_ot_out if summary else None,
                'worked_minutes': summary.worked_minutes if summary else 0,
                'summary': summary,
            }
            rows.append(row)

            if employee.branch_id:
                rows_by_branch.setdefault(employee.branch_id, []).append(row)
            if employee.department_id:
                rows_by_department.setdefault(employee.department_id, []).append(row)

        return {
            'rows': rows,
            'rows_by_branch': rows_by_branch,
            'rows_by_department': rows_by_department,
        }

    def _paginate_rows(self, request, rows):
        paginator = self.pagination_class()
        page = paginator.paginate_queryset(rows, request, view=self)
        return page, {
            'count': paginator.page.paginator.count,
            'next': paginator.get_next_link(),
            'previous': paginator.get_previous_link(),
            'page': paginator.page.number,
            'page_size': self.pagination_class.page_size,
        }

    def _build_enterprise_view(self, enterprise, attendance_date, dashboard_context):
        return {
            'id': enterprise.id,
            'name': enterprise.name,
            'stats': build_dashboard_stats(dashboard_context['rows']),
            'branches': [
                self._build_branch_view(branch, attendance_date, dashboard_context, summarize=True)
                for branch in enterprise.branches.all()
            ],
            'departments': [
                self._build_department_view(dept, attendance_date, dashboard_context, summarize=True)
                for dept in enterprise.departments.all()
            ],
        }

    def _build_branch_view(self, branch, attendance_date, dashboard_context, summarize=False, request=None):
        branch_rows = dashboard_context['rows_by_branch'].get(branch.id, [])
        
        view = {
            'id': branch.id,
            'name': branch.name,
            'stats': build_dashboard_stats(branch_rows),
        }
        
        if not summarize:
            if request is None:
                view['attendance_rows'] = [_serialize_attendance_row(row) for row in branch_rows]
            else:
                page_rows, pagination = self._paginate_rows(request, branch_rows)
                view['attendance_rows'] = [_serialize_attendance_row(row) for row in page_rows]
                view['attendance_pagination'] = pagination
        
        return view

    def _build_department_view(self, department, attendance_date, dashboard_context, summarize=False, request=None):
        dept_rows = dashboard_context['rows_by_department'].get(department.id, [])
        
        view = {
            'id': department.id,
            'name': department.name,
            'stats': build_dashboard_stats(dept_rows),
        }
        
        if not summarize:
            if request is None:
                view['attendance_rows'] = [_serialize_attendance_row(row) for row in dept_rows]
            else:
                page_rows, pagination = self._paginate_rows(request, dept_rows)
                view['attendance_rows'] = [_serialize_attendance_row(row) for row in page_rows]
                view['attendance_pagination'] = pagination

        return view


class BranchDashboardAPIView(APIView):
    """Detailed view of a specific branch with department summaries"""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request: HttpRequest, branch_id: int):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        try:
            branch = Branch.objects.get(id=branch_id, enterprise=enterprise)
        except Branch.DoesNotExist:
            return Response({'error': 'Branch not found'}, status=404)

        attendance_date = timezone.localdate()
        view_builder = HierarchicalDashboardAPIView()
        dashboard_context = view_builder._build_dashboard_context(enterprise, attendance_date)
        
        return Response({
            'branch': view_builder._build_branch_view(
                branch,
                attendance_date,
                dashboard_context,
                summarize=False,
                request=request,
            ),
            'enterprise': {
                'id': branch.enterprise.id,
                'name': branch.enterprise.name,
                'branches': [
                    {'id': b.id, 'name': b.name} for b in branch.enterprise.branches.all()
                ]
            },
            'attendance_date': str(attendance_date),
            'attendance_date_ad': _format_ad_bs(attendance_date)[0],
            'attendance_date_bs': _format_ad_bs(attendance_date)[1],
        })


class DepartmentDashboardAPIView(APIView):
    """Detailed view of a specific department with full employee attendance"""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request: HttpRequest, department_id: int):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        try:
            department = Department.objects.get(id=department_id, enterprise=enterprise)
        except Department.DoesNotExist:
            return Response({'error': 'Department not found'}, status=404)

        attendance_date = timezone.localdate()
        view_builder = HierarchicalDashboardAPIView()
        dashboard_context = view_builder._build_dashboard_context(enterprise, attendance_date)
        
        response_data = {
            'department': view_builder._build_department_view(
                department,
                attendance_date,
                dashboard_context,
                summarize=False,
                request=request,
            ),
            'enterprise': {
                'id': department.enterprise.id,
                'name': department.enterprise.name,
                'branches': [
                    {'id': b.id, 'name': b.name} for b in department.enterprise.branches.all()
                ]
            },
            'attendance_date': str(attendance_date),
            'attendance_date_ad': _format_ad_bs(attendance_date)[0],
            'attendance_date_bs': _format_ad_bs(attendance_date)[1],
        }
        
        return Response(response_data)


class PlainTextParser(BaseParser):
    """A very permissive parser that accepts any media type and returns
    the raw request body decoded as a string. This helps when devices send
    `text/plain`, no Content-Type, or other non-standard content types.
    """
    media_type = '*/*'

    def parse(self, stream, media_type=None, parser_context=None):
        data = stream.read()
        try:
            return data.decode('utf-8', errors='ignore')
        except Exception:
            return data


def _pick_value(payload: dict, keys: list[str], default=None):
    for key in keys:
        if key not in payload:
            continue
        value = payload[key]
        if isinstance(value, (list, tuple)):
            value = value[0] if value else None
        if value not in ('', None):
            return value
    return default


def _parse_iclock_row_format(raw_str: str) -> dict:
    """Parse iClock tab-separated row format.

    Common ATTLOG push format:
    PIN\tTIMESTAMP\tVERIFY\tSTATUS\tWORKCODE\tRES1\tRES2
    Example: 3\t2026-04-28 22:41:25\t0\t1\t\t0\t0

    We extract:
      - Field 0: employee identifier (PIN)
      - Field 1: timestamp
      - Field 2: verify/event code (0..5)
    """
    parts = [part.strip() for part in raw_str.split('\t')]
    if len(parts) < 2:
        return {}

    result = {}
    if parts[0].strip():
        result['PIN'] = parts[0].strip()
    if parts[1].strip():
        result['timestamp'] = parts[1].strip()

    if len(parts) > 2 and parts[2].strip():
        result['status'] = parts[2].strip()
    elif len(parts) > 3 and parts[3].strip():
        result['status'] = parts[3].strip()

    if 'status' not in result and parts[0] in {'0', '1', '2', '3', '4', '5'}:
        result['event_code'] = parts[0]

    return result


def _parse_iclock_rows(raw_body: str) -> list[dict]:
    rows: list[dict] = []
    for line in raw_body.splitlines():
        clean_line = line.strip()
        if not clean_line:
            continue
        parsed = _parse_iclock_row_format(clean_line)
        if parsed:
            rows.append(parsed)
    return rows


def _plain_text_response(message: str) -> HttpResponse:
    return HttpResponse(message, content_type='text/plain; charset=utf-8')


def _parse_request_data(request: HttpRequest) -> dict:
    data: dict[str, object] = {}
    data.update(request.GET.dict())
    data.update(request.POST.dict())

    raw_request = getattr(request, '_request', request)
    raw_body = getattr(raw_request, 'body', b'')
    if isinstance(raw_body, bytes):
        raw_body = raw_body.decode('utf-8', errors='ignore')
    raw_body = str(raw_body).strip()

    if raw_body:
        if '=' in raw_body and '\t' not in raw_body:
            for chunk in raw_body.split('&'):
                if '=' not in chunk:
                    continue
                key, value = chunk.split('=', 1)
                data[key.strip()] = value.strip()
        else:
            iclock_rows = _parse_iclock_rows(raw_body)
            if iclock_rows:
                data['rows'] = iclock_rows
                data.update(iclock_rows[-1])
            else:
                # Fallback: store as raw string.
                data['raw'] = raw_body
    return data


@method_decorator(csrf_exempt, name='dispatch')
class IClockCDataView(APIView):
    """API endpoint for iClock device data synchronization"""
    permission_classes = [AllowAny]
    parser_classes = [PlainTextParser, FormParser, MultiPartParser, JSONParser]
    
    def get(self, request: HttpRequest, *args, **kwargs):
        sn = request.GET.get('SN')
        if sn:
            register_biometric_device(sn, last_seen_at=timezone.now())
        # Get current localized time based on your settings.py
        now = timezone.localtime(timezone.now())
        stamp = now.strftime('%Y-%m-%d %H:%M:%S')

        # CRITICAL: This overrides the device's internal +8:00 default
        if 'options=all' in request.get_full_path():
            # TimeZone=345 is the specific code for Nepal (+5:45)
            return _plain_text_response(f'TimeZone=345\nRealTime=1\nStamp={stamp}\nGET OK')

        return _plain_text_response(f'GET OK\nStamp={stamp}')

    def post(self, request: HttpRequest, *args, **kwargs):
        # Some iClock devices send unexpected Content-Types (e.g. plain text or
        # octet-stream) that DRF may not have a parser for and will raise
        # UnsupportedMediaType when accessing `request.data`. Try to use
        # `request.data`, but fall back to parsing the raw body.
        raw_request = getattr(request, '_request', request)
        raw_body = getattr(raw_request, 'body', b'')
        if isinstance(raw_body, bytes):
            raw_body = raw_body.decode('utf-8', errors='ignore')
        raw_body = str(raw_body).strip()
        print(raw_body)

        try:
            payload = request.data if hasattr(request, 'data') else _parse_request_data(request)
        except UnsupportedMediaType:
            payload = _parse_request_data(request)

        # If PlainTextParser (or another parser) returned a non-dict payload,
        # fall back to the raw-body parser so text/plain ATTLOG rows are handled
        # consistently no matter how DRF exposes the body.
        if not isinstance(payload, dict):
            payload = _parse_request_data(request)

        if raw_body and isinstance(payload, dict) and 'rows' not in payload and 'raw' not in payload:
            parsed_rows = _parse_iclock_rows(raw_body)
            if parsed_rows:
                payload['rows'] = parsed_rows
                payload.update(parsed_rows[-1])
            else:
                payload['raw'] = raw_body
        
        base_payload = dict(payload) if isinstance(payload, dict) else {}
        base_payload.update(request.GET.dict())
        rows = base_payload.pop('rows', None)
        if isinstance(rows, list) and rows:
            records = [{**base_payload, **row} for row in rows if isinstance(row, dict)]
        else:
            records = [base_payload]

        recorded_count = 0
        for record_payload in records:
            sn = _pick_value(record_payload, ['SN', 'sn', 'device_sn', 'DeviceSN'], 'unknown')
            employee_identifier = _pick_value(
                record_payload,
                ['PIN', 'pin', 'UserID', 'userid', 'USERID', 'EMPID', 'empid', 'employee_id', 'device_id', 'CardNo', 'cardno', 'ID', 'id'],
            )
            event_code = parse_event_code(
                _pick_value(record_payload, ['event_code', 'event', 'type', 'eventtype', 'eventType', 'attendance_type', 'status'])
            )
            event_time = parse_device_timestamp(
                _pick_value(record_payload, ['timestamp', 'time', 'datetime', 'date_time', 'punch_time', 'punchTime'])
            )

            if sn:
                register_biometric_device(sn, last_seen_at=event_time)

            employee = resolve_employee(employee_identifier, device_serial=sn)
            if employee is None:
                continue

            if event_code is None:
                event_code = infer_next_event_code(employee, event_time)

            if sn:
                device = register_biometric_device(
                    sn,
                    last_seen_at=event_time,
                )


            summary, event = record_device_event(
                employee=employee,
                event_type=event_code,
                event_time=event_time,
                device_serial=str(sn),
                raw_payload=record_payload,
            )
            recorded_count += 1
        return _plain_text_response('OK')


@method_decorator(csrf_exempt, name='dispatch')
class IClockGetRequestView(APIView):
    """API endpoint for iClock heartbeat/keepalive"""
    permission_classes = [AllowAny]
    
    def get(self, request: HttpRequest, *args, **kwargs):
        return _plain_text_response('OK')

    def post(self, request: HttpRequest, *args, **kwargs):
        return _plain_text_response('OK')


@method_decorator(csrf_exempt, name='dispatch')
class ManualAttendanceEventAPIView(APIView):
    """Admin endpoint to manually post a check-in/check-out/break/OT event.

    Useful when an employee missed a punch. The event is recorded through the
    normal pipeline (so attendance summaries and hourly employee transactions
    are reconciled automatically) and the updated summary is returned.

    POST body:
    - employee_id: id of the employee (must belong to the admin's enterprise)
    - event_type: 0-5 or 'checkin'/'checkout'/'breakin'/'breakout'/'otin'/'otout'
    - event_time: optional ISO datetime (defaults to now); use a past value to
      backfill an event on a previous day
    """
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        employee_id = _parse_optional_int(request.data.get('employee_id'))
        if employee_id is None:
            return Response({'error': 'employee_id is required'}, status=400)

        employee = Employee.objects.filter(id=employee_id, enterprise=enterprise).first()
        if employee is None:
            return Response({'error': 'Employee not found for your enterprise'}, status=404)

        event_code = parse_event_code(request.data.get('event_type'))
        if event_code is None:
            return Response(
                {'error': "event_type must be one of: checkin, checkout, breakin, breakout, otin, otout (or code 0-5)"},
                status=400,
            )

        event_time = request.data.get('event_time')
        parsed_time = parse_device_timestamp(event_time) if event_time else timezone.now()

        summary, event = record_device_event(
            employee=employee,
            event_type=event_code,
            event_time=parsed_time,
            source='manual',
            raw_payload={'posted_by': str(request.user.id)},
        )

        attendance_date = summary.attendance_date
        return Response({
            'message': 'Event recorded successfully',
            'event': {
                'id': event.id,
                'employee_id': employee.id,
                'event_type': event.event_type,
                'event_time': event.event_time.isoformat(),
            },
            'attendance_date': str(attendance_date),
            'attendance_date_bs': str(summary.attendance_date_bs) if summary.attendance_date_bs else None,
            'summary': _serialize_summary_min(summary),
        })


def _truthy(value) -> bool:
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in ('1', 'true', 'yes', 'on')


def _parse_clock_time(value):
    """Parse 'HH:MM' or 'HH:MM:SS' into a datetime.time, or None if blank/invalid."""
    if value in (None, ''):
        return None
    raw = str(value).strip()
    for fmt in ('%H:%M', '%H:%M:%S'):
        try:
            return datetime.strptime(raw, fmt).time()
        except ValueError:
            continue
    raise ValueError(raw)


class ManualPunchAPIView(APIView):
    """Admin endpoint to mark attendance for many employees at once.

    Meant for when the biometric device is down: the admin picks a day, the
    employees, and the check-in / check-out times, and a CHECK_IN and/or
    CHECK_OUT event is recorded for each employee through the normal pipeline
    (summaries, payroll transactions and SSE all update as usual).

    POST body:
    - employee_ids: list of employee ids (must belong to the admin's enterprise)
    - date: AD date 'YYYY-MM-DD' (BS accepted when date_format='bs'); defaults to today
    - check_in: 'HH:MM' (optional)
    - check_out: 'HH:MM' (optional)
    - use_schedule: if true, each employee's own arrival/departure time is used
      in place of check_in / check_out (only for the punches being recorded:
      include_check_in / include_check_out pick which ones, both default true)
    - skip_existing: default true; don't add a check-in (check-out) for an
      employee who already has one on that day, so device punches that did get
      through are not duplicated
    - note: optional free-text reason, stored on the event
    """
    permission_classes = [IsAuthenticated, IsAdminRole]
    MAX_EMPLOYEES = 1000

    def post(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        raw_ids = request.data.get('employee_ids')
        if not isinstance(raw_ids, list) or not raw_ids:
            return Response({'error': 'employee_ids must be a non-empty list'}, status=400)
        employee_ids = {_parse_optional_int(value) for value in raw_ids}
        if None in employee_ids:
            return Response({'error': 'employee_ids must contain only integer ids'}, status=400)
        if len(employee_ids) > self.MAX_EMPLOYEES:
            return Response({'error': f'At most {self.MAX_EMPLOYEES} employees per request'}, status=400)

        employees = list(
            Employee.objects.filter(id__in=employee_ids, enterprise=enterprise).order_by('name', 'id')
        )
        missing = employee_ids - {employee.id for employee in employees}
        if missing:
            return Response(
                {'error': 'Some employees were not found for your enterprise', 'missing_ids': sorted(missing)},
                status=404,
            )

        raw_date = request.data.get('date')
        punch_date = _parse_date_param(raw_date, date_format=request.data.get('date_format')) if raw_date else timezone.localdate()
        if punch_date is None:
            return Response({'error': 'Invalid date'}, status=400)
        if punch_date > timezone.localdate():
            return Response({'error': 'Cannot mark attendance for a future date'}, status=400)

        use_schedule = _truthy(request.data.get('use_schedule'))
        include_check_in = _truthy(request.data.get('include_check_in', True))
        include_check_out = _truthy(request.data.get('include_check_out', True))
        skip_existing = _truthy(request.data.get('skip_existing', True))
        note = str(request.data.get('note') or '').strip()[:500]

        try:
            check_in = _parse_clock_time(request.data.get('check_in'))
            check_out = _parse_clock_time(request.data.get('check_out'))
        except ValueError as exc:
            return Response({'error': f'Invalid time "{exc}", expected HH:MM'}, status=400)

        if not use_schedule:
            include_check_in = include_check_in and check_in is not None
            include_check_out = include_check_out and check_out is not None
            if check_in and check_out and include_check_in and include_check_out and check_out <= check_in:
                return Response({'error': 'Check-out must be after check-in'}, status=400)
        if not (include_check_in or include_check_out):
            return Response({'error': 'Provide a check-in and/or check-out time'}, status=400)

        tz = timezone.get_current_timezone()
        now = timezone.now()

        def _at(clock):
            return timezone.make_aware(datetime.combine(punch_date, clock), tz)

        existing = {}
        if skip_existing:
            for employee_id, event_type in AttendanceEvent.objects.filter(
                employee__in=employees,
                event_time__date=punch_date,
                event_type__in=[AttendanceEvent.CHECK_IN, AttendanceEvent.CHECK_OUT],
            ).values_list('employee_id', 'event_type'):
                existing.setdefault(employee_id, set()).add(event_type)

        import uuid

        batch_id = uuid.uuid4().hex
        payload = {'posted_by': str(request.user.id), 'manual_punch': True, 'batch': batch_id}
        if note:
            payload['note'] = note
        created_ids = []

        results = []
        created_count = 0
        for employee in employees:
            planned = []
            if include_check_in:
                planned.append((AttendanceEvent.CHECK_IN, employee.arrival_time if use_schedule else check_in))
            if include_check_out:
                planned.append((AttendanceEvent.CHECK_OUT, employee.departure_time if use_schedule else check_out))

            row = {'employee_id': employee.id, 'name': employee.name, 'created': [], 'skipped': []}
            for event_type, clock in planned:
                label = 'check_in' if event_type == AttendanceEvent.CHECK_IN else 'check_out'
                if clock is None:
                    row['skipped'].append({'event': label, 'reason': 'no time set'})
                    continue
                if event_type in existing.get(employee.id, set()):
                    row['skipped'].append({'event': label, 'reason': 'already recorded'})
                    continue
                event_time = _at(clock)
                if event_time > now:
                    row['skipped'].append({'event': label, 'reason': 'time is in the future'})
                    continue
                _, event = record_device_event(
                    employee=employee,
                    event_type=event_type,
                    event_time=event_time,
                    source='manual',
                    raw_payload=payload,
                )
                created_ids.append(event.id)
                row['created'].append({'event': label, 'time': event_time.isoformat()})
                created_count += 1
            results.append(row)

        return Response({
            'message': f'Recorded {created_count} punch(es) for {len(employees)} employee(s)',
            'date': str(punch_date),
            'created_count': created_count,
            'batch': batch_id if created_ids else None,
            'event_ids': created_ids,
            'skipped_count': sum(len(row['skipped']) for row in results),
            'results': results,
        })


class ManualPunchListAPIView(APIView):
    """List manually entered attendance events, newest first.

    Query params: start_date / end_date (+ dateFormat 'ad'|'bs'), defaulting
    to the last 30 days; optional employee_id. Capped at LIMIT rows.
    """
    permission_classes = [IsAuthenticated, IsAdminRole]
    LIMIT = 500

    def get(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        date_format = request.query_params.get('dateFormat') or request.query_params.get('date_format')
        end = _parse_date_param(request.query_params.get('end_date'), date_format=date_format) or timezone.localdate()
        start = _parse_date_param(request.query_params.get('start_date'), date_format=date_format) or (end - timedelta(days=30))
        if start > end:
            return Response({'error': 'start_date must be before or equal to end_date'}, status=400)

        events = (
            AttendanceEvent.objects.filter(
                source='manual',
                employee__enterprise=enterprise,
                event_time__date__range=(start, end),
            )
            .select_related('employee', 'employee__department')
            .order_by('-event_time', '-id')
        )
        employee_id = _parse_optional_int(request.query_params.get('employee_id'))
        if employee_id:
            events = events.filter(employee_id=employee_id)

        total = events.count()
        events = list(events[: self.LIMIT])

        from django.contrib.auth import get_user_model

        poster_ids = set()
        for event in events:
            raw_id = (event.raw_payload or {}).get('posted_by')
            if raw_id:
                try:
                    poster_ids.add(get_user_model()._meta.pk.to_python(raw_id))
                except Exception:
                    continue
        posters = {
            str(user.pk): (getattr(user, 'name', '') or getattr(user, 'username', '') or getattr(user, 'email', ''))
            for user in get_user_model().objects.filter(pk__in=poster_ids)
        }

        items = []
        for event in events:
            payload = event.raw_payload or {}
            local_time = timezone.localtime(event.event_time)
            ad, bs = _format_ad_bs(local_time.date())
            items.append({
                'id': event.id,
                'employee': {
                    'id': event.employee_id,
                    'name': event.employee.name,
                    'employee_code': event.employee.employee_code,
                    'department': event.employee.department.name if event.employee.department else None,
                },
                'event_type': event.event_type,
                'event_label': event.get_event_type_display(),
                'event_time': event.event_time.isoformat(),
                'date_ad': ad,
                'date_bs': bs,
                'note': payload.get('note') or '',
                'bulk': bool(payload.get('manual_punch')),
                'batch': payload.get('batch'),
                'posted_by': posters.get(str(payload.get('posted_by') or '')),
            })

        return Response({
            'start_date': str(start),
            'end_date': str(end),
            'count': total,
            'truncated': total > len(items),
            'results': items,
        })


class ManualPunchDetailAPIView(APIView):
    """DELETE a manually entered attendance event (device punches are never deletable here)."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def delete(self, request: HttpRequest, event_id: int):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        event = (
            AttendanceEvent.objects.filter(id=event_id, employee__enterprise=enterprise)
            .select_related('employee')
            .first()
        )
        if event is None:
            return Response({'error': 'Event not found'}, status=404)
        if event.source != 'manual':
            return Response({'error': 'Only manually entered punches can be deleted'}, status=400)

        summary = delete_attendance_event(event)
        return Response({
            'message': 'Punch deleted',
            'attendance_date': str(summary.attendance_date),
            'summary': _serialize_summary_min(summary),
        })


class ManualPunchUndoAPIView(APIView):
    """Undo manual punches in one go: POST {event_ids: [...]} or {batch: '<id>'}.

    Used right after a mistaken entry (the dialog keeps the ids it just
    created) and to reverse a whole bulk "Mark attendance" batch. Only
    manual events of the admin's enterprise are touched; each deletion
    recalculates the day's attendance and auto-posted daily pay.
    """
    permission_classes = [IsAuthenticated, IsAdminRole]
    MAX_EVENTS = 5000

    def post(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        events = AttendanceEvent.objects.filter(source='manual', employee__enterprise=enterprise)
        batch = str(request.data.get('batch') or '').strip()
        raw_ids = request.data.get('event_ids')
        if batch:
            events = events.filter(raw_payload__batch=batch)
        elif isinstance(raw_ids, list) and raw_ids:
            ids = {_parse_optional_int(value) for value in raw_ids}
            if None in ids:
                return Response({'error': 'event_ids must contain only integer ids'}, status=400)
            events = events.filter(id__in=ids)
        else:
            return Response({'error': 'Provide event_ids or batch'}, status=400)

        events = list(events.select_related('employee')[: self.MAX_EVENTS])
        for event in events:
            delete_attendance_event(event)
        return Response({
            'message': f'Undid {len(events)} manual punch{"" if len(events) == 1 else "es"}',
            'deleted_count': len(events),
        })


class EmployeeDashboardAPIView(APIView):
    """Self-service dashboard for the logged-in employee.

    Returns the employee record, today's attendance summary, current-month
    stats (present/absent days, worked hours) and a recent history list.

    Response shape:
    {
      'employee': {...EmployeeSerializer...},
      'today_attendance': {...} | None,
      'stats': {present_days, absent_days, total_worked_hours, current_month},
      'recent_history': [{attendance_date, present, first_check_in, last_check_out, worked_minutes}]
    }
    """
    permission_classes = [IsAuthenticated]

    def get(self, request: HttpRequest):
        employee = getattr(request.user, 'employee', None)
        if employee is None:
            return Response({'error': 'No employee profile linked to this user'}, status=403)

        today = timezone.localdate()
        enterprise = employee.enterprise

        try:
            today_summary = DailyAttendance.objects.get(employee=employee, attendance_date=today)
            today_attendance = {
                'present': bool(
                    today_summary.first_check_in
                    or today_summary.last_check_out
                    or today_summary.last_event_time
                ),
                'first_check_in': _dt_iso(today_summary.first_check_in),
                'last_check_out': _dt_iso(today_summary.last_check_out),
                'worked_minutes': today_summary.worked_minutes,
                'attendance_date': str(today),
                'attendance_date_bs': (
                    str(today_summary.attendance_date_bs) if today_summary.attendance_date_bs else None
                ),
            }
        except DailyAttendance.DoesNotExist:
            today_attendance = None

        # Current month stats (Gregorian month by default; BS month when preferred).
        ad_to_bs = None
        if enterprise and enterprise.date_format_preference == 'bs':
            try:
                from attendance.date_utils import ad_to_bs as _ad_to_bs

                ad_to_bs = _ad_to_bs
            except Exception:
                ad_to_bs = None

        month_start = today.replace(day=1)
        next_month = (month_start + timedelta(days=32)).replace(day=1)
        month_summaries = DailyAttendance.objects.filter(
            employee=employee,
            attendance_date__gte=month_start,
            attendance_date__lt=next_month,
        )

        present_days = 0
        total_minutes = 0
        present_set = set()
        for summary in month_summaries:
            if summary.attendance_date > today:
                continue
            if bool(summary.first_check_in or summary.last_check_out or summary.last_event_time):
                present_days += 1
                present_set.add(summary.attendance_date)
                total_minutes += summary.worked_minutes or 0

        absent_days = 0
        try:
            from attendance.workcalendar import is_working_day

            day = month_start
            while day <= today:
                if is_working_day(employee, day) and day not in present_set:
                    absent_days += 1
                day += timedelta(days=1)
        except Exception:
            absent_days = 0

        if ad_to_bs:
            try:
                bs_y, bs_m, _bs_d = ad_to_bs(today)
                _NEPALI_MONTHS = [
                    'Baisakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin',
                    'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra',
                ]
                current_month = _NEPALI_MONTHS[bs_m - 1]
            except Exception:
                current_month = calendar.month_name[today.month]
        else:
            current_month = calendar.month_name[today.month]

        # Recent 7 calendar days of history.
        recent_start = today - timedelta(days=6)
        recent_summaries = {
            s.attendance_date: s
            for s in DailyAttendance.objects.filter(
                employee=employee, attendance_date__gte=recent_start, attendance_date__lte=today
            )
        }
        recent_history = []
        for offset in range(7):
            d = recent_start + timedelta(days=offset)
            s = recent_summaries.get(d)
            if s is None:
                recent_history.append(
                    {'attendance_date': str(d), 'present': False, 'first_check_in': None,
                     'last_check_out': None, 'worked_minutes': 0}
                )
            else:
                recent_history.append({
                    'attendance_date': str(s.attendance_date),
                    'present': bool(s.first_check_in or s.last_check_out or s.last_event_time),
                    'first_check_in': _dt_iso(s.first_check_in),
                    'last_check_out': _dt_iso(s.last_check_out),
                    'worked_minutes': s.worked_minutes or 0,
                })

        from enterprise.serializers import EmployeeSerializer

        employee_serializer = EmployeeSerializer(employee, context={'request': request})
        return Response({
            'employee': employee_serializer.data,
            'today_attendance': today_attendance,
            'stats': {
                'present_days': present_days,
                'absent_days': absent_days,
                'total_worked_hours': round(total_minutes / 60, 2),
                'current_month': current_month,
            },
            'recent_history': recent_history,
        })


def _sse_event_stream(request):
    """Streaming generator for SSE events. Returns event text blocks.

    This is a simple public stream. For production you'd want auth and
    a more robust broker (Redis, channels, etc.).
    """
    q = subscribe()

    try:
        # Keep yielding events from the queue as they arrive
        while True:
            try:
                data = q.get()
            except GeneratorExit:
                break
            if data is None:
                continue
            # SSE requires lines beginning with 'data: '
            yield f"data: {data}\n\n"
    finally:
        unsubscribe(q)


def sse_events_view(request: HttpRequest):
    # StreamingHttpResponse with the proper SSE content type
    response = StreamingHttpResponse(_sse_event_stream(request), content_type='text/event-stream')
    response['Cache-Control'] = 'no-cache'
    response['X-Accel-Buffering'] = 'no'
    return response


class LateArrivalsAPIView(APIView):
    """API endpoint for late arrivals on a given date with optional filters.
    
    Query params:
    - attendance_date: Date to check (default today)
    - branch_id: Filter by branch ID (optional)
    - department_id: Filter by department ID (optional)
    """
    permission_classes = [IsAuthenticated, IsAdminRole]
    pagination_class = DefaultPagination

    def get(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        # Support both AD and BS date inputs. The frontend should send
        # `dateFormat=bs` when providing Nepali (Bikram Sambat) dates so
        # the backend can convert them to AD for querying.
        date_format = request.query_params.get('dateFormat') or request.query_params.get('date_format')
        attendance_date = _parse_date_param(request.query_params.get('attendance_date'), date_format=date_format)

        branch_id = _parse_optional_int(request.query_params.get('branch_id'))
        department_id = _parse_optional_int(request.query_params.get('department_id'))

        if request.query_params.get('branch_id') and branch_id is None:
            return Response({'error': 'Invalid branch_id'}, status=400)
        if request.query_params.get('department_id') and department_id is None:
            return Response({'error': 'Invalid department_id'}, status=400)
        if branch_id and not Branch.objects.filter(id=branch_id, enterprise=enterprise).exists():
            return Response({'error': 'Branch not found for your enterprise'}, status=404)
        if department_id and not Department.objects.filter(id=department_id, enterprise=enterprise).exists():
            return Response({'error': 'Department not found for your enterprise'}, status=404)
        
        late_arrivals = get_late_arrivals(
            attendance_date=attendance_date,
            branch_id=branch_id,
            department_id=department_id,
            enterprise_id=enterprise.id,
        )

        paginator = self.pagination_class()
        page_arrivals = paginator.paginate_queryset(late_arrivals, request, view=self)

        serialized = []
        for arrival in page_arrivals:
            employee = arrival.get('employee')
            emp_data = _serialize_employee_min(employee)

            serialized.append({
                'employee': emp_data,
                'check_in': _dt_iso(arrival.get('check_in')),
                'scheduled_arrival': _dt_iso(arrival.get('scheduled_arrival')),
                'late_seconds': int(arrival.get('late_seconds') or 0),
                'late_minutes': round(arrival.get('late_seconds', 0) / 60, 1),
            })

        requested_format = _get_requested_date_format(request)

        return Response({
            'late_arrivals': serialized,
            'count': paginator.page.paginator.count,
            'attendance_date': str(attendance_date or timezone.localdate()),
            'attendance_date_ad': _format_ad_bs(attendance_date or timezone.localdate())[0],
            'attendance_date_bs': _format_ad_bs(attendance_date or timezone.localdate())[1],
            'requested_date_format': requested_format,
            'pagination': {
                'next': paginator.get_next_link(),
                'previous': paginator.get_previous_link(),
                'page': paginator.page.number,
                'page_size': self.pagination_class.page_size,
            },
        })


class EarlyDeparturesAPIView(APIView):
    """API endpoint for early departures on a given date with optional filters.
    
    Query params:
    - attendance_date: Date to check (default today)
    - branch_id: Filter by branch ID (optional)
    - department_id: Filter by department ID (optional)
    """
    permission_classes = [IsAuthenticated, IsAdminRole]
    pagination_class = DefaultPagination

    def get(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        # Support both AD and BS date inputs. The frontend should send
        # `dateFormat=bs` when providing Nepali (Bikram Sambat) dates so
        # the backend can convert them to AD for querying.
        date_format = request.query_params.get('dateFormat') or request.query_params.get('date_format')
        attendance_date = _parse_date_param(request.query_params.get('attendance_date'), date_format=date_format)

        branch_id = _parse_optional_int(request.query_params.get('branch_id'))
        department_id = _parse_optional_int(request.query_params.get('department_id'))

        if request.query_params.get('branch_id') and branch_id is None:
            return Response({'error': 'Invalid branch_id'}, status=400)
        if request.query_params.get('department_id') and department_id is None:
            return Response({'error': 'Invalid department_id'}, status=400)
        if branch_id and not Branch.objects.filter(id=branch_id, enterprise=enterprise).exists():
            return Response({'error': 'Branch not found for your enterprise'}, status=404)
        if department_id and not Department.objects.filter(id=department_id, enterprise=enterprise).exists():
            return Response({'error': 'Department not found for your enterprise'}, status=404)
        
        early_departures = get_early_departures(
            attendance_date=attendance_date,
            branch_id=branch_id,
            department_id=department_id,
            enterprise_id=enterprise.id,
        )

        paginator = self.pagination_class()
        page_departures = paginator.paginate_queryset(early_departures, request, view=self)

        serialized = []
        for departure in page_departures:
            employee = departure.get('employee')
            emp_data = _serialize_employee_min(employee)

            serialized.append({
                'employee': emp_data,
                'check_out': _dt_iso(departure.get('check_out')),
                'scheduled_departure': _dt_iso(departure.get('scheduled_departure')),
                'early_seconds': int(departure.get('early_seconds') or 0),
                'early_minutes': round(departure.get('early_seconds', 0) / 60, 1),
            })

        requested_format = _get_requested_date_format(request)

        return Response({
            'early_departures': serialized,
            'count': paginator.page.paginator.count,
            'attendance_date': str(attendance_date or timezone.localdate()),
            'attendance_date_ad': _format_ad_bs(attendance_date or timezone.localdate())[0],
            'attendance_date_bs': _format_ad_bs(attendance_date or timezone.localdate())[1],
            'requested_date_format': requested_format,
            'pagination': {
                'next': paginator.get_next_link(),
                'previous': paginator.get_previous_link(),
                'page': paginator.page.number,
                'page_size': self.pagination_class.page_size,
            },
        })


def _parse_date_param(value: str | None, *, date_format: str | None = None):
    if not value:
        return None

    if date_format == 'bs':
        try:
            from .date_utils import parse_nepali_date_string, bs_to_ad

            normalized = value.replace('/', '-')
            y, m, d = parse_nepali_date_string(normalized)
            return bs_to_ad(y, m, d)
        except Exception:
            return None

    # Try AD formats first
    for fmt in ('%Y-%m-%d', '%Y/%m/%d'):
        try:
            return datetime.strptime(value, fmt).date()
        except (TypeError, ValueError):
            continue

    return None


def _resolve_report_range(request: HttpRequest):
    date_format = request.query_params.get('dateFormat') or request.query_params.get('date_format')
    start_date = _parse_date_param(request.query_params.get('start_date'), date_format=date_format)
    end_date = _parse_date_param(request.query_params.get('end_date'), date_format=date_format)

    meta = {}
    # Record the requested date format so callers / responses can echo it back
    meta['requested_date_format'] = str(date_format).lower() if date_format else ('ad' if (start_date or end_date or request.query_params.get('year') or request.query_params.get('month')) else None)

    if start_date or end_date:
        start_date = start_date or end_date or timezone.localdate()
        end_date = end_date or start_date
        if start_date > end_date:
            return None, None, {'error': 'start_date must be before or equal to end_date'}
        meta['mode'] = 'range'
        return start_date, end_date, meta

    year = request.query_params.get('year')
    month = request.query_params.get('month')
    try:
        if year:
            year = int(year)
        else:
            year = timezone.localdate().year
        if month:
            month = int(month)
        else:
            month = timezone.localdate().month
    except (ValueError, TypeError):
        return None, None, {'error': 'Invalid year or month'}

    _, last_day = calendar.monthrange(year, month)
    meta['mode'] = 'month'
    meta['year'] = year
    meta['month'] = month
    return date(year, month, 1), date(year, month, last_day), meta


class MonthlySummaryAPIView(APIView):
    """Return a compact monthly attendance summary per employee.

    Query params:
    - year: integer (defaults to current year)
    - month: integer 1..12 (defaults to current month)
    - branch_id, department_id optional filters
    """
    permission_classes = [IsAuthenticated, IsAdminRole]
    pagination_class = DefaultPagination

    def get(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        start, end, meta = _resolve_report_range(request)
        if meta.get('error'):
            return Response(meta, status=400)

        branch_id = _parse_optional_int(request.query_params.get('branch_id'))
        department_id = _parse_optional_int(request.query_params.get('department_id'))
        employee_id = _parse_optional_int(request.query_params.get('employee_id'))

        if request.query_params.get('branch_id') and branch_id is None:
            return Response({'error': 'Invalid branch_id'}, status=400)
        if request.query_params.get('department_id') and department_id is None:
            return Response({'error': 'Invalid department_id'}, status=400)
        if request.query_params.get('employee_id') and employee_id is None:
            return Response({'error': 'Invalid employee_id'}, status=400)
        if branch_id and not Branch.objects.filter(id=branch_id, enterprise=enterprise).exists():
            return Response({'error': 'Branch not found for your enterprise'}, status=404)
        if department_id and not Department.objects.filter(id=department_id, enterprise=enterprise).exists():
            return Response({'error': 'Department not found for your enterprise'}, status=404)
        if employee_id and not Employee.objects.filter(id=employee_id, enterprise=enterprise).exists():
            return Response({'error': 'Employee not found for your enterprise'}, status=404)

        # Employees to include
        employees = Employee.objects.filter(enterprise=enterprise).select_related('department__enterprise')
        if branch_id:
            employees = employees.filter(branch_id=branch_id)
        if department_id:
            employees = employees.filter(department_id=department_id)
        if employee_id:
            employees = employees.filter(id=employee_id)

        summaries = DailyAttendance.objects.filter(
            attendance_date__range=(start, end),
            employee__enterprise=enterprise,
        ).select_related('employee', 'employee__department')
        if employee_id:
            summaries = summaries.filter(employee_id=employee_id)

        # Index by employee
        by_emp = {}
        for s in summaries:
            by_emp.setdefault(s.employee_id, []).append(s)

        result = []
        total_days = (end - start).days + 1
        from .workcalendar import make_working_day_checker, holiday_between

        is_working_day = make_working_day_checker(enterprise, start, end)
        holiday_list = holiday_between(enterprise, start, end)
        holiday_dates = {h['date']: h['name'] for h in holiday_list}
        days = []
        current_day = start
        while current_day <= end:
            days.append(current_day)
            current_day += timedelta(days=1)

        from leave.services import leave_markers_for_range

        leave_markers = leave_markers_for_range(enterprise, start, end)

        for emp in employees.order_by('name', 'employee_code'):
            records = by_emp.get(emp.id, [])
            records_by_date = {str(r.attendance_date): r for r in records}
            emp_leave = leave_markers.get(emp.id, {})
            present_days = 0
            present_working_days = 0
            off_day_worked_minutes = 0
            working_day_count = 0
            holiday_count = 0
            weekly_off_count = 0
            leave_days = 0.0
            absent_working_days = 0
            for day in days:
                record = records_by_date.get(str(day))
                is_wd = is_working_day(emp, day)
                if is_wd:
                    working_day_count += 1
                    if bool(record and record.present):
                        present_days += 1
                        present_working_days += 1
                    else:
                        marker = emp_leave.get(day)
                        if marker:
                            leave_days += 0.5 if marker in ('am', 'pm') else 1.0
                        else:
                            absent_working_days += 1
                else:
                    if day in holiday_dates:
                        holiday_count += 1
                    else:
                        weekly_off_count += 1
                    if record:
                        off_day_worked_minutes += int(record.worked_minutes or 0)
            absent_days = total_days - present_days
            late_days = sum(1 for r in records if _late_seconds_for(r) > 0)
            worked_minutes = sum(int(r.worked_minutes or 0) for r in records)

            result.append({
                'employee': {
                    'id': emp.id,
                    'employee_code': emp.employee_code,
                    'name': emp.name,
                },
                'total_days': total_days,
                'present_days': present_days,
                'absent_days': absent_days,
                'working_days': working_day_count,
                'present_working_days': present_working_days,
                'absent_working_days': absent_working_days,
                'leave_days': round(leave_days, 2),
                'holidays': holiday_count,
                'weekly_offs': weekly_off_count,
                'overtime_minutes': off_day_worked_minutes,
                'overtime_hours': round(off_day_worked_minutes / 60, 2),
                'late_days': late_days,
                'worked_minutes': worked_minutes,
                'worked_hours': round(worked_minutes / 60, 2),
            })

        paginator = self.pagination_class()
        page = paginator.paginate_queryset(result, request, view=self)

        response_data = {
            'start_date': str(start),
            'end_date': str(end),
            'start_date_ad': _format_ad_bs(start)[0],
            'start_date_bs': _format_ad_bs(start)[1],
            'end_date_ad': _format_ad_bs(end)[0],
            'end_date_bs': _format_ad_bs(end)[1],
            'requested_date_format': meta.get('requested_date_format'),
            'calendar': {
                'holidays': [
                    {'name': h['name'], 'date': str(h['date'])}
                    for h in holiday_list
                ],
            },
            'summary': page,
            'count': paginator.page.paginator.count,
            'pagination': {
                'next': paginator.get_next_link(),
                'previous': paginator.get_previous_link(),
                'page': paginator.page.number,
                'page_size': self.pagination_class.page_size,
            },
        }
        if meta.get('mode') == 'month':
            response_data['year'] = meta['year']
            response_data['month'] = meta['month']

        return Response(response_data)


class MonthlySummaryDetailedAPIView(APIView):
    """Return a detailed per-employee per-day matrix for a month.

    Query params same as MonthlySummaryAPIView.
    """
    permission_classes = [IsAuthenticated, IsAdminRole]
    pagination_class = DefaultPagination

    def get(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        start, end, meta = _resolve_report_range(request)
        if meta.get('error'):
            return Response(meta, status=400)

        branch_id = _parse_optional_int(request.query_params.get('branch_id'))
        department_id = _parse_optional_int(request.query_params.get('department_id'))
        employee_id = _parse_optional_int(request.query_params.get('employee_id'))

        if request.query_params.get('branch_id') and branch_id is None:
            return Response({'error': 'Invalid branch_id'}, status=400)
        if request.query_params.get('department_id') and department_id is None:
            return Response({'error': 'Invalid department_id'}, status=400)
        if request.query_params.get('employee_id') and employee_id is None:
            return Response({'error': 'Invalid employee_id'}, status=400)
        if branch_id and not Branch.objects.filter(id=branch_id, enterprise=enterprise).exists():
            return Response({'error': 'Branch not found for your enterprise'}, status=404)
        if department_id and not Department.objects.filter(id=department_id, enterprise=enterprise).exists():
            return Response({'error': 'Department not found for your enterprise'}, status=404)
        if employee_id and not Employee.objects.filter(id=employee_id, enterprise=enterprise).exists():
            return Response({'error': 'Employee not found for your enterprise'}, status=404)

        employees = Employee.objects.filter(enterprise=enterprise).select_related('department__enterprise')
        if branch_id:
            employees = employees.filter(branch_id=branch_id)
        if department_id:
            employees = employees.filter(department_id=department_id)
        if employee_id:
            employees = employees.filter(id=employee_id)

        employee_ids = list(employees.values_list('id', flat=True))

        summaries = DailyAttendance.objects.filter(
            attendance_date__range=(start, end),
            employee__enterprise=enterprise,
        ).select_related('employee', 'employee__department')
        if employee_id:
            summaries = summaries.filter(employee_id=employee_id)
        by_emp = {}
        for s in summaries:
            by_emp.setdefault(s.employee_id, {})[str(s.attendance_date)] = DailyAttendanceSerializer(s).data

        events_by_emp_date: dict[int, dict[str, list[AttendanceEvent]]] = {}
        if employee_ids:
            attendance_events = (
                AttendanceEvent.objects.filter(
                    employee_id__in=employee_ids,
                    event_time__date__range=(start, end),
                )
                .order_by('event_time', 'id')
            )
            for event in attendance_events:
                event_day = timezone.localtime(event.event_time).date()
                events_by_emp_date.setdefault(event.employee_id, {}).setdefault(str(event_day), []).append(event)

        days = []
        current_day = start
        while current_day <= end:
            days.append(current_day)
            current_day += timedelta(days=1)
        from .workcalendar import make_working_day_checker, holiday_between

        is_working_day = make_working_day_checker(enterprise, start, end)
        holiday_list = holiday_between(enterprise, start, end)
        holiday_dates = {h['date']: h['name'] for h in holiday_list}

        from leave.services import leave_markers_for_range

        leave_markers = leave_markers_for_range(enterprise, start, end)
        rows = []
        for emp in employees.order_by('name', 'employee_code'):
            emp_days = by_emp.get(emp.id, {})
            emp_leave = leave_markers.get(emp.id, {})
            # Build day entries
            day_entries = []
            for day_value in days:
                entry = emp_days.get(str(day_value))
                day_holiday = holiday_dates.get(day_value)
                day_is_working = is_working_day(emp, day_value)
                day_events = events_by_emp_date.get(emp.id, {}).get(str(day_value), [])
                break_sessions = []
                current_break_out = None
                for event in day_events:
                    if event.event_type == AttendanceEvent.BREAK_OUT:
                        if current_break_out is not None:
                            break_sessions.append({'break_out': current_break_out, 'break_in': None})
                        current_break_out = event.event_time
                    elif event.event_type == AttendanceEvent.BREAK_IN:
                        if current_break_out is not None:
                            break_sessions.append({'break_out': current_break_out, 'break_in': event.event_time})
                            current_break_out = None
                        else:
                            break_sessions.append({'break_out': None, 'break_in': event.event_time})

                if current_break_out is not None:
                    break_sessions.append({'break_out': current_break_out, 'break_in': None})

                first_break_out = next((session.get('break_out') for session in break_sessions if session.get('break_out')), None)
                last_break_in = next((session.get('break_in') for session in reversed(break_sessions) if session.get('break_in')), None)

                if entry:
                    day_entries.append({
                        **entry,
                        'is_working_day': day_is_working,
                        'holiday': day_holiday,
                        'leave': emp_leave.get(day_value),
                        'break_out': _dt_iso(first_break_out),
                        'break_in': _dt_iso(last_break_in),
                        'break_sessions': [
                            {
                                'break_out': _dt_iso(session.get('break_out')),
                                'break_in': _dt_iso(session.get('break_in')),
                            }
                            for session in break_sessions
                        ],
                    })
                else:
                    ad, bs = _format_ad_bs(day_value)
                    day_entries.append({
                        'attendance_date': ad,
                        'attendance_date_ad': ad,
                        'attendance_date_bs': bs,
                        'present': False,
                        'is_working_day': day_is_working,
                        'holiday': day_holiday,
                        'leave': emp_leave.get(day_value),
                        'break_out': _dt_iso(first_break_out),
                        'break_in': _dt_iso(last_break_in),
                        'break_sessions': [
                            {
                                'break_out': _dt_iso(session.get('break_out')),
                                'break_in': _dt_iso(session.get('break_in')),
                            }
                            for session in break_sessions
                        ],
                    })

            rows.append({
                'employee': {'id': emp.id, 'name': emp.name, 'employee_code': emp.employee_code},
                'days': day_entries,
            })

        paginator = self.pagination_class()
        page = paginator.paginate_queryset(rows, request, view=self)

        response_data = {
            'start_date': str(start),
            'end_date': str(end),
            'start_date_ad': _format_ad_bs(start)[0],
            'start_date_bs': _format_ad_bs(start)[1],
            'end_date_ad': _format_ad_bs(end)[0],
            'end_date_bs': _format_ad_bs(end)[1],
            'requested_date_format': meta.get('requested_date_format'),
            'calendar': {
                'holidays': [
                    {'name': h['name'], 'date': str(h['date'])}
                    for h in holiday_list
                ],
            },
            'days_in_range': len(days),
            'rows': page,
            'count': paginator.page.paginator.count,
            'pagination': {
                'next': paginator.get_next_link(),
                'previous': paginator.get_previous_link(),
                'page': paginator.page.number,
                'page_size': self.pagination_class.page_size,
            },
        }
        if meta.get('mode') == 'month':
            response_data['year'] = meta['year']
            response_data['month'] = meta['month']

        return Response(response_data)


class AttendanceRegisterAPIView(APIView):
    """Unpaginated per-employee, per-day attendance register for exports.

    Query params: same range params as the monthly summary (start_date /
    end_date + dateFormat, or year / month), plus optional branch_id,
    department_id and employee_id filters. Range is capped at MAX_DAYS.
    """
    permission_classes = [IsAuthenticated, IsAdminRole]
    MAX_DAYS = 62

    def get(self, request: HttpRequest):
        from .register import build_attendance_register

        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        start, end, meta = _resolve_report_range(request)
        if meta.get('error'):
            return Response(meta, status=400)
        if (end - start).days + 1 > self.MAX_DAYS:
            return Response({'error': f'Range is limited to {self.MAX_DAYS} days'}, status=400)

        employees = Employee.objects.filter(enterprise=enterprise)
        for param, field, model in (
            ('branch_id', 'branch_id', Branch),
            ('department_id', 'department_id', Department),
            ('employee_id', 'id', Employee),
        ):
            raw = request.query_params.get(param)
            if not raw:
                continue
            value = _parse_optional_int(raw)
            if value is None:
                return Response({'error': f'Invalid {param}'}, status=400)
            if not model.objects.filter(id=value, enterprise=enterprise).exists():
                return Response({'error': f'{param} not found for your enterprise'}, status=404)
            employees = employees.filter(**{field: value})

        return Response(build_attendance_register(enterprise, start, end, employees))


def sse_events_view(request: HttpRequest):
    # StreamingHttpResponse with the proper SSE content type
    response = StreamingHttpResponse(_sse_event_stream(request), content_type='text/event-stream')
    response['Cache-Control'] = 'no-cache'
    response['X-Accel-Buffering'] = 'no'
    return response


@method_decorator(csrf_exempt, name='dispatch')
class IClockDataParserView(APIView):
    """API endpoint for parsing and storing iClock device data"""
    permission_classes = [AllowAny]
    parser_classes = [PlainTextParser, FormParser, MultiPartParser, JSONParser]

    def post(self, request: HttpRequest, *args, **kwargs):
        raw_request = getattr(request, '_request', request)
        raw_body = getattr(raw_request, 'body', b'')
        if isinstance(raw_body, bytes):
            raw_body = raw_body.decode('utf-8', errors='ignore')
        raw_body = str(raw_body).strip()

        if not raw_body:
            return Response({'error': 'No data received'}, status=400)

        lines = raw_body.splitlines()
        for line in lines:
            try:
                parts = line.split()
                if len(parts) < 4:
                    logger.warning(f"Skipping malformed line: {line}")
                    continue

                # Format: 3	2026-05-04 20:52:43	0	1		0	0
                # User ID, Timestamp, Checkin/Checkout type
                user_id = parts[0]
                timestamp_str = f"{parts[1]} {parts[2]}"
                check_type_str = parts[3]

                # Parse the timestamp
                timestamp = datetime.strptime(timestamp_str, '%Y-%m-%d %H:%M:%S')

                # Determine check-in or check-out
                # 0 for check-in, 1 for check-out
                if check_type_str == '0':
                    check_in_time = timestamp
                    check_out_time = None
                elif check_type_str == '1':
                    check_in_time = None
                    check_out_time = timestamp
                else:
                    logger.warning(f"Unknown check type '{check_type_str}' in line: {line}")
                    continue

                # Get or create the employee
                employee, created = Employee.objects.get_or_create(employee_id=user_id)
                if created:
                    logger.info(f"Created new employee with ID: {user_id}")

                # Create or update the attendance record
                # This logic assumes one record per day per employee.
                # If multiple check-ins/outs per day are possible, this needs adjustment.
                record, created = DailyAttendance.objects.get_or_create(
                    employee=employee,
                    attendance_date=timestamp.date(),
                    defaults={'first_check_in': check_in_time, 'last_check_out': check_out_time}
                )

                # Ensure BS date is populated for created records (and kept consistent)
                try:
                    from attendance.date_utils import ad_to_bs, format_bs_date

                    y, m, d = ad_to_bs(record.attendance_date)
                    next_bs = format_bs_date(y, m, d)
                    if created or record.attendance_date_bs != next_bs:
                        record.attendance_date_bs = next_bs
                        record.save(update_fields=['attendance_date_bs'])
                except Exception:
                    # Non-fatal: continue processing even if conversion fails
                    pass

                if not created:
                    if check_in_time:
                        record.first_check_in = check_in_time
                    if check_out_time:
                        record.last_check_out = check_out_time
                    record.save()
                
                logger.info(f"Processed line: {line}")

            except Exception as e:
                logger.error(f"Error processing line: {line} - {e}")
                continue

        return Response({'status': 'Data processed successfully'}, status=status.HTTP_200_OK)
