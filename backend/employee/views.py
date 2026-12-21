from datetime import date as _date, timedelta

from django.db.models import Sum
from django.db.models.functions import TruncMonth
from django.http import HttpRequest
from django.utils import timezone
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from leave.models import LeaveBalance, LeaveRequest, LeaveType
from leave.serializers import LeaveBalanceSerializer, LeaveRequestSerializer
from leave.services import LeaveError, compute_leave_days, get_or_create_balance, overlapping_request, parse_leave_date, working_days_in_range
from transaction.models import EmployeeTransaction

from .serializers import PayrollTransactionSerializer


def _dt_iso(value):
    try:
        return value.isoformat() if value is not None else None
    except Exception:
        return None


class DefaultPagination(PageNumberPagination):
    page_size = 30
    page_size_query_param = None
    max_page_size = 30


def _get_employee(user):
    """Return the Employee linked to this user, or None."""
    emp = getattr(user, 'employee', None)
    return emp


class PayrollSummaryAPIView(APIView):
    """Monthly payroll summary for the logged-in user.

    Returns current due, and a month-by-month breakdown of earned vs paid
    amounts. If the user has no linked employee record, returns empty data.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request: HttpRequest):
        employee = _get_employee(request.user)
        if employee is None:
            return Response({'employee': None, 'current_due': 0, 'monthly_summary': []})

        transactions = EmployeeTransaction.objects.filter(employee=employee)
        year = request.query_params.get('year')

        if year:
            try:
                year = int(year)
            except (TypeError, ValueError):
                year = None

        if year:
            from datetime import date as _date
            transactions = transactions.filter(
                date__gte=_date(year, 1, 1),
                date__lte=_date(year, 12, 31),
            )

        monthly = (
            transactions
            .annotate(month=TruncMonth('date'))
            .values('month')
            .distinct()
            .order_by('-month')
        )

        monthly_data = []
        for entry in monthly:
            month_date = entry['month']
            month_txns = transactions.filter(
                date__year=month_date.year,
                date__month=month_date.month,
            )
            credited = month_txns.filter(amount__gt=0).aggregate(t=Sum('amount'))['t'] or 0
            # Absence deductions are posted as negative salary entries: they
            # reduce what was earned, they are not payments to the employee.
            deducted = abs(month_txns.filter(amount__lt=0, monthly_salary=True).aggregate(t=Sum('amount'))['t'] or 0)
            paid = abs(month_txns.filter(amount__lt=0, monthly_salary=False).aggregate(t=Sum('amount'))['t'] or 0)
            earned = float(credited) - float(deducted)
            count = month_txns.count()

            monthly_data.append({
                'month': month_date.strftime('%Y-%m'),
                'total_earned': round(earned, 2),
                'total_deducted': round(float(deducted), 2),
                'total_paid': round(float(paid), 2),
                'net': round(earned - float(paid), 2),
                'transaction_count': count,
            })

        return Response({
            'employee': {
                'id': employee.id,
                'name': employee.name,
                'employee_code': employee.employee_code,
                'salary_type': employee.salary_type,
                'hourly_rate': employee.hourly_rate,
                'monthly_salary': employee.monthly_salary,
            },
            'current_due': employee.due or 0,
            'monthly_summary': monthly_data,
        })


class PayrollTransactionsAPIView(APIView):
    """Transaction list for the logged-in user with running balance.

    Query params:
    - month: filter by month (YYYY-MM format, optional)
    - page: pagination
    """
    permission_classes = [IsAuthenticated]
    pagination_class = DefaultPagination

    def get(self, request: HttpRequest):
        employee = _get_employee(request.user)
        if employee is None:
            return Response({
                'employee': None,
                'summary': {'total_earned': 0, 'total_paid': 0, 'net': 0},
                'transactions': [],
                'count': 0,
                'next': None,
                'previous': None,
            })

        qs = EmployeeTransaction.objects.filter(employee=employee).order_by('date', 'id')

        month = request.query_params.get('month')
        if month:
            try:
                parts = month.split('-')
                year, mon = int(parts[0]), int(parts[1])
                from datetime import date as _date
                start = _date(year, mon, 1)
                if mon == 12:
                    end = _date(year + 1, 1, 1)
                else:
                    end = _date(year, mon + 1, 1)
                qs = qs.filter(date__gte=start, date__lt=end)
            except (ValueError, IndexError):
                pass

        rows = list(qs)

        running = {}
        running_balances = {}
        for row in rows:
            running[row.employee_id] = running.get(row.employee_id, 0) + (row.amount or 0)
            running_balances[row.id] = round(running[row.employee_id], 2)

        serializer = PayrollTransactionSerializer(
            rows,
            many=True,
            context={'running_balances': running_balances},
        )

        paginator = self.pagination_class()
        page = paginator.paginate_queryset(serializer.data, request, view=self)

        total_earned = round(sum(r.amount for r in rows if r.amount > 0), 2)
        total_paid = round(abs(sum(r.amount for r in rows if r.amount < 0)), 2)

        return Response({
            'employee': {
                'id': employee.id,
                'name': employee.name,
                'employee_code': employee.employee_code,
                'due': employee.due,
                'salary_type': employee.salary_type,
                'monthly_salary': employee.monthly_salary,
            },
            'summary': {
                'total_earned': total_earned,
                'total_paid': total_paid,
                'net': round(total_earned - total_paid, 2),
            },
            'transactions': page,
            'count': paginator.page.paginator.count,
            'next': paginator.get_next_link(),
            'previous': paginator.get_previous_link(),
        })


class PayrollCurrentDueAPIView(APIView):
    """Current due balance and last payment info for the logged-in user."""
    permission_classes = [IsAuthenticated]

    def get(self, request: HttpRequest):
        employee = _get_employee(request.user)
        if employee is None:
            return Response({
                'employee_id': None,
                'name': request.user.name if hasattr(request.user, 'name') else request.user.email,
                'employee_code': None,
                'due': 0,
                'salary_type': 'fixed_monthly',
                'hourly_rate': None,
                'monthly_salary': None,
                'last_payment_date': None,
                'last_payment_amount': None,
            })

        last_payment = (
            EmployeeTransaction.objects
            .filter(employee=employee, amount__lt=0)
            .order_by('-date')
            .first()
        )

        return Response({
            'employee_id': employee.id,
            'name': employee.name,
            'employee_code': employee.employee_code,
            'due': employee.due or 0,
            'salary_type': employee.salary_type,
            'hourly_rate': employee.hourly_rate,
            'monthly_salary': employee.monthly_salary,
            'last_payment_date': last_payment.date if last_payment else None,
            'last_payment_amount': last_payment.amount if last_payment else None,
        })


# ---------------------------------------------------------------------------
# Employee self-service: Leave
# ---------------------------------------------------------------------------


class EmployeeLeaveBalancesAPIView(APIView):
    """Return leave balances for the logged-in employee."""
    permission_classes = [IsAuthenticated]

    def get(self, request: HttpRequest):
        employee = _get_employee(request.user)
        if employee is None:
            return Response({'balances': []})

        year = request.query_params.get('year')
        try:
            year = int(year) if year else timezone.localdate().year
        except (TypeError, ValueError):
            year = timezone.localdate().year

        balances = LeaveBalance.objects.filter(
            employee=employee, year=year
        ).select_related('leave_type')

        return Response({'balances': LeaveBalanceSerializer(balances, many=True).data})


class EmployeeLeaveRequestsAPIView(APIView):
    """List and create leave requests for the logged-in employee."""
    permission_classes = [IsAuthenticated]
    pagination_class = DefaultPagination

    def get(self, request: HttpRequest):
        employee = _get_employee(request.user)
        if employee is None:
            return Response({'requests': [], 'count': 0, 'next': None, 'previous': None})

        qs = LeaveRequest.objects.filter(
            employee=employee
        ).select_related('leave_type', 'approved_by').order_by('-created_at')

        status_filter = request.query_params.get('status')
        if status_filter:
            qs = qs.filter(status=status_filter)

        serializer = LeaveRequestSerializer(qs, many=True)

        paginator = self.pagination_class()
        page = paginator.paginate_queryset(serializer.data, request, view=self)
        return paginator.get_paginated_response(page)

    def post(self, request: HttpRequest):
        employee = _get_employee(request.user)
        if employee is None:
            return Response({'error': 'No employee profile linked to this user'}, status=400)

        enterprise = employee.enterprise
        if enterprise is None:
            return Response({'error': 'No enterprise linked to this employee'}, status=400)

        leave_type_id = request.data.get('leave_type_id')
        start_date_str = request.data.get('start_date')
        end_date_str = request.data.get('end_date') or start_date_str
        leave_duration = request.data.get('leave_duration', 'full')
        reason = request.data.get('reason', '')

        if not leave_type_id or not start_date_str:
            return Response({'error': 'leave_type_id and start_date are required'}, status=400)

        leave_type = LeaveType.objects.filter(id=leave_type_id, enterprise=enterprise, active=True).first()
        if leave_type is None:
            return Response({'error': 'Leave type not found'}, status=404)

        start = parse_leave_date(start_date_str)
        end = parse_leave_date(end_date_str)
        if start is None or end is None:
            return Response({'error': 'Invalid date format. Use YYYY-MM-DD.'}, status=400)
        if end < start:
            return Response({'error': 'end_date must be on or after start_date.'}, status=400)

        if leave_duration in ('am', 'pm') and start != end:
            return Response({'error': 'Half-day leave must cover a single day.'}, status=400)

        if leave_type.max_consecutive_days is not None:
            consecutive = len(working_days_in_range(employee, start, end))
            if leave_duration in ('am', 'pm'):
                consecutive = 1
            if consecutive > leave_type.max_consecutive_days:
                return Response(
                    {'error': f'Maximum {leave_type.max_consecutive_days} consecutive day(s) allowed for {leave_type.name}.'},
                    status=400,
                )

        days = compute_leave_days(employee, start, end, leave_duration)

        overlap = overlapping_request(employee, start, end)
        if overlap is not None:
            return Response(
                {'error': f'Overlaps with an existing {overlap.status} request ({overlap.leave_type.name} {overlap.start_date}..{overlap.end_date}).'},
                status=400,
            )

        req = LeaveRequest.objects.create(
            employee=employee,
            enterprise=enterprise,
            leave_type=leave_type,
            start_date=start,
            end_date=end,
            leave_duration=leave_duration,
            days=days,
            reason=reason,
        )

        return Response(
            {'request': LeaveRequestSerializer(req).data, 'message': 'Leave request submitted'},
            status=201,
        )


# ---------------------------------------------------------------------------
# Employee self-service: Attendance monthly detail
# ---------------------------------------------------------------------------


class EmployeeAttendanceMonthlyAPIView(APIView):
    """Day-by-day attendance for the logged-in employee in a given month."""
    permission_classes = [IsAuthenticated]

    def get(self, request: HttpRequest):
        employee = _get_employee(request.user)
        if employee is None:
            return Response({'days': [], 'summary': {}})

        today = timezone.localdate()

        month_str = request.query_params.get('month')
        try:
            parts = month_str.split('-')
            year, month = int(parts[0]), int(parts[1])
            start = _date(year, month, 1)
            if month == 12:
                end = _date(year + 1, 1, 1)
            else:
                end = _date(year, month + 1, 1)
        except (AttributeError, ValueError, IndexError):
            start = today.replace(day=1)
            if start.month == 12:
                end = _date(start.year + 1, 1, 1)
            else:
                end = _date(start.year, start.month + 1, 1)

        from attendance.models import DailyAttendance

        summaries = {
            s.attendance_date: s
            for s in DailyAttendance.objects.filter(
                employee=employee, attendance_date__gte=start, attendance_date__lt=end
            )
        }

        days = []
        present_count = 0
        total_minutes = 0
        day = start
        while day < end:
            s = summaries.get(day)
            is_present = bool(s and (s.first_check_in or s.last_check_out or s.last_event_time))
            if is_present:
                present_count += 1
                total_minutes += s.worked_minutes or 0

            days.append({
                'date': str(day),
                'present': is_present,
                'first_check_in': _dt_iso(s.first_check_in) if s else None,
                'last_check_out': _dt_iso(s.last_check_out) if s else None,
                'worked_minutes': (s.worked_minutes or 0) if s else 0,
            })
            day += timedelta(days=1)

        return Response({
            'month': start.strftime('%Y-%m'),
            'days': days,
            'summary': {
                'present_days': present_count,
                'total_worked_hours': round(total_minutes / 60, 2),
                'total_days': (end - start).days,
            },
        })


# ---------------------------------------------------------------------------
# Employee self-service: Own profile
# ---------------------------------------------------------------------------


class EmployeeProfileAPIView(APIView):
    """Return the logged-in employee's own profile details."""
    permission_classes = [IsAuthenticated]

    def get(self, request: HttpRequest):
        employee = _get_employee(request.user)
        if employee is None:
            return Response({'error': 'No employee profile linked to this user'}, status=404)

        from enterprise.serializers import EmployeeSerializer
        return Response({
            'employee': EmployeeSerializer(employee, context={'request': request}).data,
        })


# ---------------------------------------------------------------------------
# Employee self-service: Detailed attendance report
# ---------------------------------------------------------------------------


class EmployeeAttendanceReportAPIView(APIView):
    """Detailed per-day attendance report for the logged-in employee.

    Returns data in the same shape as the admin MonthlySummaryDetailedAPIView
    but scoped to the single logged-in employee.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request: HttpRequest):
        employee = _get_employee(request.user)
        if employee is None:
            return Response({'rows': [], 'count': 0})

        from attendance.models import AttendanceEvent, DailyAttendance
        from attendance.serializers import DailyAttendanceSerializer
        from attendance.views import _dt_iso, _format_ad_bs
        from attendance.workcalendar import make_working_day_checker, holiday_between
        from leave.services import leave_markers_for_range

        today = timezone.localdate()
        start_date = request.query_params.get('start_date')
        end_date = request.query_params.get('end_date')

        try:
            start = _date.fromisoformat(start_date) if start_date else today.replace(day=1)
            end = _date.fromisoformat(end_date) if end_date else today
        except (ValueError, TypeError):
            start = today.replace(day=1)
            end = today

        enterprise = employee.enterprise
        if enterprise is None:
            return Response({'rows': [], 'count': 0})

        # Fetch attendance summaries
        summaries = {
            str(s.attendance_date): DailyAttendanceSerializer(s).data
            for s in DailyAttendance.objects.filter(
                employee=employee,
                attendance_date__range=(start, end),
            )
        }

        # Fetch attendance events for break sessions
        events = list(
            AttendanceEvent.objects.filter(
                employee=employee,
                event_time__date__range=(start, end),
            ).order_by('event_time', 'id')
        )
        events_by_date: dict[str, list] = {}
        for event in events:
            day_str = str(timezone.localtime(event.event_time).date())
            events_by_date.setdefault(day_str, []).append(event)

        # Build day list
        days_list = []
        current = start
        while current <= end:
            days_list.append(current)
            current += timedelta(days=1)

        is_working_day = make_working_day_checker(enterprise, start, end)
        holiday_list = holiday_between(enterprise, start, end)
        holiday_dates = {h['date']: h['name'] for h in holiday_list}
        leave_markers = leave_markers_for_range(enterprise, start, end)
        emp_leave = leave_markers.get(employee.id, {})

        # Build day entries
        day_entries = []
        for day_value in days_list:
            entry = summaries.get(str(day_value))
            day_str = str(day_value)
            day_holiday = holiday_dates.get(day_value)
            day_is_working = is_working_day(employee, day_value)
            day_events = events_by_date.get(day_str, [])

            # Compute break sessions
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

            first_break_out = next((s.get('break_out') for s in break_sessions if s.get('break_out')), None)
            last_break_in = next((s.get('break_in') for s in reversed(break_sessions) if s.get('break_in')), None)

            if entry:
                day_entries.append({
                    **entry,
                    'is_working_day': day_is_working,
                    'holiday': day_holiday,
                    'leave': emp_leave.get(day_value),
                    'break_out': _dt_iso(first_break_out),
                    'break_in': _dt_iso(last_break_in),
                    'break_sessions': [
                        {'break_out': _dt_iso(s.get('break_out')), 'break_in': _dt_iso(s.get('break_in'))}
                        for s in break_sessions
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
                        {'break_out': _dt_iso(s.get('break_out')), 'break_in': _dt_iso(s.get('break_in'))}
                        for s in break_sessions
                    ],
                })

        return Response({
            'start_date': str(start),
            'end_date': str(end),
            'start_date_ad': _format_ad_bs(start)[0],
            'start_date_bs': _format_ad_bs(start)[1],
            'end_date_ad': _format_ad_bs(end)[0],
            'end_date_bs': _format_ad_bs(end)[1],
            'days_in_range': len(days_list),
            'rows': [{
                'employee': {'id': employee.id, 'name': employee.name, 'employee_code': employee.employee_code},
                'days': day_entries,
            }],
            'count': 1,
        })
