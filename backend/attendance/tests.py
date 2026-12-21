from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from datetime import datetime
from rest_framework.test import APIClient

from attendance.models import AttendanceEvent, DailyAttendance
from attendance.date_utils import ad_to_bs, format_bs_date
from attendance.services import build_dashboard_rows, parse_device_timestamp, record_device_event
from enterprise.models import Employee, Enterprise, Branch
from device.models import BiometricDevice, EmployeeBiometricMapping


class AttendanceAggregationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.enterprise = Enterprise.objects.create(name='Test Enterprise')
        self.user = get_user_model().objects.create_user(
            username='admin',
            password='pass12345',
            email='admin@example.com',
            name='Admin User',
            is_staff=True,
        )
        self.employee = Employee.objects.create(
            employee_code='EMP001',
            name='Alice Example',
            user=self.user,
            enterprise=self.enterprise,
        )
        self.client.force_authenticate(user=self.user)

    def test_earliest_check_in_and_latest_check_out_are_kept(self):
        first_in = timezone.now().replace(hour=9, minute=0, second=0, microsecond=0)
        second_in = first_in + timezone.timedelta(minutes=15)
        first_out = first_in + timezone.timedelta(hours=8)
        second_out = first_out + timezone.timedelta(minutes=45)

        record_device_event(self.employee, AttendanceEvent.CHECK_IN, first_in)
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, second_in)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, first_out)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, second_out)

        summary = DailyAttendance.objects.get(employee=self.employee, attendance_date=timezone.localdate(first_in))
        self.assertEqual(summary.first_check_in, first_in)
        self.assertEqual(summary.last_check_out, second_out)
        self.assertTrue(summary.present)
        self.assertGreater(summary.worked_minutes, 0)

    def test_dashboard_includes_registered_staff_without_events(self):
        other_employee = Employee.objects.create(employee_code='EMP002', name='Bob Example')
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, timezone.now())

        rows = build_dashboard_rows()
        self.assertEqual(len(rows), 2)
        bob_row = next(row for row in rows if row['employee'] == other_employee)
        self.assertFalse(bob_row['present'])
        self.assertEqual(bob_row['worked_minutes'], 0)

    def test_dashboard_stats_include_present_absent_avg_highest_lowest(self):
        bob = Employee.objects.create(employee_code='EMP002', name='Bob Example', enterprise=self.enterprise)
        base_time = timezone.now().replace(hour=9, minute=0, second=0, microsecond=0)

        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base_time)
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, base_time + timezone.timedelta(hours=8))

        record_device_event(bob, AttendanceEvent.CHECK_IN, base_time)
        record_device_event(bob, AttendanceEvent.CHECK_OUT, base_time + timezone.timedelta(hours=6))

        charlie = Employee.objects.create(employee_code='EMP003', name='Charlie Example', enterprise=self.enterprise)

        response = self.client.get('/attendance/api/daily/')
        self.assertEqual(response.status_code, 200)

        payload = response.json()
        stats = payload['stats']

        self.assertEqual(stats['total_employees'], 3)
        self.assertEqual(stats['present_today'], 2)
        self.assertEqual(stats['absent_today'], 1)
        self.assertEqual(stats['average_worked_minutes'], 280)
        self.assertAlmostEqual(stats['average_worked_hours'], 4.67, places=2)

        self.assertEqual(stats['highest_working_time']['employee']['employee_code'], 'EMP001')
        self.assertEqual(stats['highest_working_time']['worked_minutes'], 480)
        self.assertEqual(stats['lowest_working_time']['employee']['employee_code'], 'EMP002')
        self.assertEqual(stats['lowest_working_time']['worked_minutes'], 360)

    def test_iclock_cdata_endpoint_accepts_device_payload(self):
        response = self.client.get('/iclock/cdata/', {'SN': 'DEVICE-01'})
        self.assertEqual(response.status_code, 200)
        self.assertIn('Stamp=', response.content.decode())
        self.assertTrue(BiometricDevice.objects.filter(serial_number='DEVICE-01').exists())

        response = self.client.post(
            '/iclock/cdata/',
            data={'SN': 'DEVICE-01', 'PIN': 'EMP001', 'event_code': '0', 'timestamp': '2026-04-28 09:00:00'},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content.decode().strip(), 'OK')
        self.assertEqual(AttendanceEvent.objects.count(), 1)
        self.assertEqual(DailyAttendance.objects.count(), 1)

    def test_daily_response_includes_bs_date_fields(self):
        base_time = timezone.now().replace(hour=9, minute=0, second=0, microsecond=0)
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base_time)

        response = self.client.get('/attendance/api/daily/')
        self.assertEqual(response.status_code, 200)

        payload = response.json()
        bs_year, bs_month, bs_day = ad_to_bs(timezone.localdate(base_time))
        expected_bs = format_bs_date(bs_year, bs_month, bs_day)

        self.assertEqual(payload['attendance_date_ad'], str(timezone.localdate(base_time)))
        self.assertEqual(payload['attendance_date_bs'], expected_bs)

        row = payload['attendance_rows'][0]
        self.assertEqual(row['summary']['attendance_date_ad'], str(timezone.localdate(base_time)))
        self.assertEqual(row['summary']['attendance_date_bs'], expected_bs)

    def test_parse_device_timestamp_accepts_iso_8601_zulu(self):
        parsed = parse_device_timestamp('2026-08-09T03:15:00.000Z')
        self.assertEqual(parsed.utcoffset().total_seconds(), 0)
        self.assertEqual(parsed.replace(tzinfo=None), datetime(2026, 8, 9, 3, 15))

    def test_manual_event_posts_selected_time_not_now(self):
        self.employee.role = 'admin'
        self.employee.salary_type = 'fixed_monthly'
        self.employee.save()
        response = self.client.post(
            '/attendance/api/attendance/manual-event/',
            {
                'employee_id': self.employee.id,
                'event_type': 0,
                'event_time': '2026-08-09T03:15:00.000Z',
            },
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.content)
        event_id = response.json()['event']['id']
        stored = AttendanceEvent.objects.get(id=event_id)
        self.assertEqual(stored.event_time.replace(tzinfo=None), datetime(2026, 8, 9, 3, 15))
        self.assertEqual(stored.event_time.utcoffset().total_seconds(), 0)

    def _make_admin(self):
        self.employee.role = 'admin'
        self.employee.salary_type = 'fixed_monthly'
        self.employee.save()

    def test_manual_punch_marks_check_in_and_out_for_many_employees(self):
        self._make_admin()
        bob = Employee.objects.create(employee_code='EMP002', name='Bob', enterprise=self.enterprise)
        response = self.client.post(
            '/attendance/api/attendance/manual-punch/',
            {
                'employee_ids': [self.employee.id, bob.id],
                'date': '2026-08-09',
                'check_in': '09:05',
                'check_out': '17:30',
                'note': 'Device offline',
            },
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['created_count'], 4)

        tz = timezone.get_current_timezone()
        summary = DailyAttendance.objects.get(employee=bob, attendance_date='2026-08-09')
        self.assertTrue(summary.present)
        self.assertEqual(summary.first_check_in.astimezone(tz).strftime('%H:%M'), '09:05')
        self.assertEqual(summary.last_check_out.astimezone(tz).strftime('%H:%M'), '17:30')
        event = AttendanceEvent.objects.filter(employee=bob).first()
        self.assertEqual(event.source, 'manual')
        self.assertEqual(event.raw_payload['note'], 'Device offline')

    def test_manual_punch_skips_existing_device_punches(self):
        self._make_admin()
        tz = timezone.get_current_timezone()
        record_device_event(
            self.employee, AttendanceEvent.CHECK_IN, timezone.make_aware(datetime(2026, 8, 9, 8, 50), tz)
        )
        response = self.client.post(
            '/attendance/api/attendance/manual-punch/',
            {'employee_ids': [self.employee.id], 'date': '2026-08-09', 'check_in': '09:00', 'check_out': '18:00'},
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body['created_count'], 1)
        self.assertEqual(body['results'][0]['skipped'][0]['reason'], 'already recorded')
        self.assertEqual(
            AttendanceEvent.objects.filter(employee=self.employee, event_type=AttendanceEvent.CHECK_IN).count(), 1
        )

    def test_manual_punch_uses_employee_schedule(self):
        self._make_admin()
        self.employee.arrival_time = datetime(2000, 1, 1, 10, 0).time()
        self.employee.departure_time = datetime(2000, 1, 1, 16, 0).time()
        self.employee.save()
        response = self.client.post(
            '/attendance/api/attendance/manual-punch/',
            {'employee_ids': [self.employee.id], 'date': '2026-08-09', 'use_schedule': True},
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.content)
        summary = DailyAttendance.objects.get(employee=self.employee, attendance_date='2026-08-09')
        self.assertEqual(summary.worked_minutes, 360)

    def test_manual_punch_rejects_other_enterprise_and_bad_input(self):
        self._make_admin()
        other = Enterprise.objects.create(name='Other')
        outsider = Employee.objects.create(employee_code='X1', name='Outsider', enterprise=other)
        url = '/attendance/api/attendance/manual-punch/'
        response = self.client.post(
            url, {'employee_ids': [outsider.id], 'date': '2026-08-09', 'check_in': '09:00'}, format='json'
        )
        self.assertEqual(response.status_code, 404)
        response = self.client.post(
            url,
            {'employee_ids': [self.employee.id], 'date': '2026-08-09', 'check_in': '18:00', 'check_out': '09:00'},
            format='json',
        )
        self.assertEqual(response.status_code, 400)
        response = self.client.post(url, {'employee_ids': [self.employee.id], 'date': '2026-08-09'}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertFalse(AttendanceEvent.objects.filter(employee=outsider).exists())

    def test_manual_punch_list_and_delete(self):
        self._make_admin()
        self.client.post(
            '/attendance/api/attendance/manual-punch/',
            {'employee_ids': [self.employee.id], 'date': '2026-08-09', 'check_in': '09:00', 'check_out': '17:00',
             'note': 'Device offline'},
            format='json',
        )
        listing = self.client.get(
            '/attendance/api/attendance/manual-punches/', {'start_date': '2026-08-01', 'end_date': '2026-08-31'}
        )
        self.assertEqual(listing.status_code, 200, listing.content)
        results = listing.json()['results']
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0]['event_label'], 'Check-Out')
        self.assertEqual(results[0]['note'], 'Device offline')
        self.assertEqual(results[0]['posted_by'], 'Admin User')

        response = self.client.delete(f"/attendance/api/attendance/manual-punches/{results[0]['id']}/")
        self.assertEqual(response.status_code, 200, response.content)
        summary = DailyAttendance.objects.get(employee=self.employee, attendance_date='2026-08-09')
        self.assertIsNone(summary.last_check_out)
        self.assertTrue(summary.present)

        self.client.delete(f"/attendance/api/attendance/manual-punches/{results[1]['id']}/")
        summary.refresh_from_db()
        self.assertFalse(summary.present)
        self.assertIsNone(summary.last_event_type)

    def test_manual_punch_delete_refuses_device_events(self):
        self._make_admin()
        _, event = record_device_event(self.employee, AttendanceEvent.CHECK_IN, timezone.now())
        response = self.client.delete(f'/attendance/api/attendance/manual-punches/{event.id}/')
        self.assertEqual(response.status_code, 400)
        self.assertTrue(AttendanceEvent.objects.filter(id=event.id).exists())

    def test_deleting_manual_check_out_reverses_daily_salary(self):
        from transaction.models import EmployeeTransaction

        self._make_admin()
        self.employee.salary_type = 'hourly'
        self.employee.hourly_rate = 100
        self.employee.due = 0
        self.employee.save()
        # 2026-08-10 is a Monday (a working day under the default calendar).
        self.client.post(
            '/attendance/api/attendance/manual-punch/',
            {'employee_ids': [self.employee.id], 'date': '2026-08-10', 'check_in': '09:00', 'check_out': '17:00'},
            format='json',
        )
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 800)
        self.assertTrue(EmployeeTransaction.objects.filter(employee=self.employee, daily_salary=True).exists())

        check_out = AttendanceEvent.objects.get(employee=self.employee, event_type=AttendanceEvent.CHECK_OUT)
        self.client.delete(f'/attendance/api/attendance/manual-punches/{check_out.id}/')
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.due, 0)
        self.assertFalse(EmployeeTransaction.objects.filter(employee=self.employee, daily_salary=True).exists())

    def test_attendance_register_computes_planned_actual_ot_and_status(self):
        self._make_admin()
        tz = timezone.get_current_timezone()
        self.employee.arrival_time = datetime(2000, 1, 1, 10, 0).time()
        self.employee.departure_time = datetime(2000, 1, 1, 13, 0).time()
        self.employee.save()
        # Mon 2026-08-10: in 09:49, out 13:18 -> early in 11, late out 18, OT 29
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, timezone.make_aware(datetime(2026, 8, 10, 9, 49), tz))
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, timezone.make_aware(datetime(2026, 8, 10, 13, 18), tz))
        # Tue 2026-08-11: in 10:12, out 12:50 -> late in 12, early out 10
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, timezone.make_aware(datetime(2026, 8, 11, 10, 12), tz))
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, timezone.make_aware(datetime(2026, 8, 11, 12, 50), tz))

        response = self.client.get(
            '/attendance/api/reports/attendance-register/', {'start_date': '2026-08-08', 'end_date': '2026-08-12'}
        )
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body['enterprise']['name'], 'Test Enterprise')
        days = {d['date_ad']: d for d in body['employees'][0]['days']}

        mon = days['2026-08-10']
        self.assertEqual((mon['status'], mon['planned_in'], mon['planned_minutes']), ('P', '10:00', 180))
        self.assertEqual((mon['check_in'], mon['check_out'], mon['worked_minutes']), ('09:49', '13:18', 209))
        self.assertEqual((mon['ot_minutes'], mon['early_in_minutes'], mon['late_out_minutes']), (29, 11, 18))

        tue = days['2026-08-11']
        self.assertEqual((tue['late_in_minutes'], tue['early_out_minutes'], tue['ot_minutes']), (12, 10, 0))

        self.assertEqual(days['2026-08-12']['status'], 'A')
        self.assertEqual(days['2026-08-09']['status'], 'A')  # Sunday is a working day by default
        sat = days['2026-08-08']
        self.assertEqual((sat['status'], sat['planned_minutes'], sat['planned_in']), ('W', 0, None))
        totals = body['employees'][0]['totals']
        self.assertEqual((totals['present'], totals['absent'], totals['late_count']), (2, 2, 1))

    def test_manual_punch_undo_by_batch_and_by_ids(self):
        self._make_admin()
        bob = Employee.objects.create(employee_code='EMP002', name='Bob', enterprise=self.enterprise)
        tz = timezone.get_current_timezone()
        _, device_event = record_device_event(bob, AttendanceEvent.CHECK_IN, timezone.make_aware(datetime(2026, 8, 9, 8, 0), tz))
        first = self.client.post(
            '/attendance/api/attendance/manual-punch/',
            {'employee_ids': [self.employee.id, bob.id], 'date': '2026-08-09', 'check_in': '09:00', 'check_out': '17:00'},
            format='json',
        ).json()
        self.assertEqual(first['created_count'], 3)  # Bob's device check-in is kept, so only his check-out
        self.assertEqual(len(first['event_ids']), 3)

        response = self.client.post('/attendance/api/attendance/manual-punches/undo/', {'batch': first['batch']}, format='json')
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['deleted_count'], 3)
        self.assertFalse(AttendanceEvent.objects.filter(source='manual').exists())
        self.assertTrue(AttendanceEvent.objects.filter(id=device_event.id).exists())
        self.assertFalse(DailyAttendance.objects.get(employee=self.employee, attendance_date='2026-08-09').present)
        self.assertTrue(DailyAttendance.objects.get(employee=bob, attendance_date='2026-08-09').present)

        single = self.client.post(
            '/attendance/api/attendance/manual-event/',
            {'employee_id': self.employee.id, 'event_type': 0, 'event_time': '2026-08-09T04:00:00Z'},
            format='json',
        ).json()
        response = self.client.post(
            '/attendance/api/attendance/manual-punches/undo/',
            {'event_ids': [single['event']['id'], device_event.id]},
            format='json',
        )
        # The device punch in the list is ignored; only the manual one is undone.
        self.assertEqual(response.json()['deleted_count'], 1)
        self.assertTrue(AttendanceEvent.objects.filter(id=device_event.id).exists())

    def test_daily_dashboard_uses_selected_date(self):
        from attendance.models import Holiday

        self._make_admin()
        tz = timezone.get_current_timezone()
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, timezone.make_aware(datetime(2026, 8, 10, 9, 0), tz))
        record_device_event(self.employee, AttendanceEvent.CHECK_OUT, timezone.make_aware(datetime(2026, 8, 10, 17, 0), tz))
        Holiday.objects.create(enterprise=self.enterprise, name='Janai Purnima', date=datetime(2026, 8, 9).date())

        day = self.client.get('/attendance/api/daily/', {'attendance_date': '2026-08-10', 'date_format': 'ad'}).json()
        self.assertEqual(day['attendance_date'], '2026-08-10')
        self.assertEqual(day['stats']['present_today'], 1)
        self.assertEqual(day['stats']['average_worked_minutes'], 480)
        self.assertTrue(day['attendance_rows'][0]['present'])

        holiday = self.client.get('/attendance/api/daily/', {'attendance_date': '2026-08-09'}).json()
        self.assertEqual(holiday['day_info'], {'is_working_day': False, 'holiday': 'Janai Purnima'})
        self.assertEqual(holiday['stats']['present_today'], 0)

        bs = format_bs_date(*ad_to_bs(datetime(2026, 8, 10).date()))
        by_bs = self.client.get('/attendance/api/daily/', {'attendance_date': bs, 'date_format': 'bs'}).json()
        self.assertEqual(by_bs['attendance_date'], '2026-08-10')

        today = self.client.get('/attendance/api/daily/').json()
        self.assertEqual(today['attendance_date'], str(timezone.localdate()))
        self.assertEqual(self.client.get('/attendance/api/daily/', {'attendance_date': 'nope'}).status_code, 400)

    def test_monthly_summary_accepts_bs_dates_when_date_format_is_bs(self):
        base_time = timezone.make_aware(datetime(2026, 5, 5, 9, 0, 0), timezone.get_current_timezone())
        record_device_event(self.employee, AttendanceEvent.CHECK_IN, base_time)

        bs_year, bs_month, bs_day = ad_to_bs(base_time.date())
        bs_date = format_bs_date(bs_year, bs_month, bs_day)

        response = self.client.get(
            '/attendance/api/reports/monthly-summary/',
            {'start_date': bs_date, 'end_date': bs_date, 'dateFormat': 'bs'},
        )
        self.assertEqual(response.status_code, 200)

        payload = response.json()
        self.assertEqual(payload['start_date'], str(base_time.date()))
        self.assertEqual(payload['end_date'], str(base_time.date()))
        self.assertEqual(payload['start_date_bs'], bs_date)
        self.assertEqual(payload['end_date_bs'], bs_date)

    def test_iclock_cdata_uses_device_specific_employee_mapping(self):
        enterprise = Enterprise.objects.create(name='Acme')
        branch = Branch.objects.create(enterprise=enterprise, name='Main')
        device = BiometricDevice.objects.create(enterprise=enterprise, branch=branch, serial_number='DEVICE-02')

        other_user = get_user_model().objects.create_user(
            username='other',
            password='pass12345',
            email='other@example.com',
            name='Other User',
        )
        other_employee = Employee.objects.create(employee_code='EMP999', name='Mapped Employee', user=other_user, enterprise=enterprise, branch=branch)
        EmployeeBiometricMapping.objects.create(employee=other_employee, device=device, device_user_id='1')

        response = self.client.post(
            '/iclock/cdata/?SN=DEVICE-02',
            data='1\t2026-04-28 09:00:00\t0\t1\t\t0\t0',
            content_type='text/plain',
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(AttendanceEvent.objects.count(), 1)
        self.assertEqual(AttendanceEvent.objects.first().employee, other_employee)

    def test_iclock_cdata_parses_attlog_tab_separated_rows(self):
        response = self.client.post(
            '/iclock/cdata/?SN=DEVICE-01',
            data='EMP001\t2026-04-28 22:41:25\t0\t1\t\t0\t0',
            content_type='text/plain',
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content.decode().strip(), 'OK')
        self.assertEqual(AttendanceEvent.objects.count(), 1)

        event = AttendanceEvent.objects.first()
        self.assertEqual(event.employee, self.employee)
        self.assertEqual(event.event_type, AttendanceEvent.CHECK_OUT)

    def test_iclock_cdata_parses_raw_body_when_query_params_are_present(self):
        response = self.client.post(
            '/iclock/cdata/?SN=DEVICE-01&table=ATTLOG&Stamp=9999',
            data='EMP001\t2026-04-28 22:41:25\t0\t1\t\t0\t0',
            content_type='text/plain',
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content.decode().strip(), 'OK')
        self.assertEqual(AttendanceEvent.objects.count(), 1)

        event = AttendanceEvent.objects.first()
        self.assertEqual(event.employee, self.employee)
        self.assertEqual(event.event_type, AttendanceEvent.CHECK_OUT)

    def test_iclock_cdata_parses_multiple_attlog_rows(self):
        raw_payload = (
            'EMP001\t2026-04-28 22:41:10\t0\t1\t\t0\t0\n'
            'EMP001\t2026-04-28 22:42:25\t0\t0\t\t0\t0\n'
        )
        response = self.client.post(
            '/iclock/cdata/?SN=DEVICE-01',
            data=raw_payload,
            content_type='text/plain',
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content.decode().strip(), 'OK')
        self.assertEqual(AttendanceEvent.objects.count(), 2)

    def test_iclock_cdata_constant_status_is_normalized(self):
        raw_payload = (
            'EMP001\t2026-04-28 08:00:00\t0\t1\t\t0\t0\n'
            'EMP001\t2026-04-28 17:00:00\t0\t1\t\t0\t0\n'
        )

        response = self.client.post(
            '/iclock/cdata/?SN=DEVICE-01',
            data=raw_payload,
            content_type='text/plain',
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content.decode().strip(), 'OK')

        events = list(AttendanceEvent.objects.order_by('event_time', 'id'))
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0].event_type, AttendanceEvent.CHECK_IN)
        self.assertEqual(events[1].event_type, AttendanceEvent.CHECK_OUT)
