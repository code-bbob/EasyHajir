from django.conf import settings
from django.db import models
from django.utils import timezone
from datetime import time as _time

# Create your models here.

class Enterprise(models.Model):
    DATE_FORMAT_CHOICES = [
        ('ad', 'Gregorian (AD)'),
        ('bs', 'Nepali (BS)'),
    ]
    
    name = models.CharField(max_length=255)
    address = models.TextField(blank=True, null=True)
    contact_email = models.EmailField(blank=True, null=True)
    contact_phone = models.CharField(max_length=20, blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    licensed = models.BooleanField(default=False)
    licensed_until = models.DateField(blank=True, null=True)
    max_alowed_employees = models.PositiveIntegerField(default=0)
    date_format_preference = models.CharField(
        max_length=2,
        choices=DATE_FORMAT_CHOICES,
        default='ad',
        help_text='Preferred date format for attendance and reports'
    )
    working_days = models.JSONField(
        default=None,
        blank=True,
        null=True,
        help_text='Company-wide working weekdays as [0..6] (Mon=0 ... Sun=6). Defaults to Sun-Fri.',
    )

    class Meta:
        ordering = ['name']

    def __str__(self) -> str:
        return self.name
    

class Branch(models.Model):
    enterprise = models.ForeignKey(Enterprise, on_delete=models.CASCADE, related_name='branches')
    name = models.CharField(max_length=255)
    address = models.TextField(blank=True, null=True)
    contact_email = models.EmailField(blank=True, null=True)
    contact_phone = models.CharField(max_length=20, blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    working_days = models.JSONField(
        default=None,
        blank=True,
        null=True,
        help_text='Branch working weekdays as [0..6] (Mon=0 ... Sun=6). Falls back to the enterprise default when unset.',
    )

    class Meta:
        ordering = ['name']
        unique_together = ('enterprise', 'name')

    def __str__(self) -> str:
        return f'{self.name} ({self.enterprise.name})'
    

class Department(models.Model):

    enterprise = models.ForeignKey(Enterprise, on_delete=models.CASCADE, related_name='departments')
    name = models.CharField(max_length=255)
    arrival_time = models.TimeField(default=_time(hour=9, minute=0))
    departure_time = models.TimeField(default=_time(hour=18, minute=0))
    created_at = models.DateTimeField(auto_now_add=True)
    working_days = models.JSONField(
        default=None,
        blank=True,
        null=True,
        help_text='Department working weekdays as [0..6] (Mon=0 ... Sun=6). Falls back to the enterprise default when unset.',
    )
    
    class Meta:
        ordering = ['name']
        unique_together = ('enterprise', 'name')
    
    def __str__(self) -> str:
        return f'{self.name} ({self.enterprise.name})'


class Employee(models.Model):
    employee_code = models.CharField(max_length=64,blank=True)
    name = models.CharField(max_length=255)
    avatar = models.ImageField(upload_to='employee_avatars/', blank=True, null=True)
    enterprise = models.ForeignKey(
        Enterprise,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name='employees',
    )
    branch = models.ForeignKey(
        Branch,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name='employees',
    )
    department = models.ForeignKey(
        Department,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name='employees',
    )
    arrival_time = models.TimeField(default=_time(hour=9, minute=0))
    departure_time = models.TimeField(default=_time(hour=18, minute=0))
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name='employee',
    )
    email = models.EmailField(blank=True, null=True)
    address = models.CharField(max_length=255, blank=True, null=True)
    phone = models.CharField(max_length=20, blank=True, null=True)
    dob = models.DateField(blank=True, null=True)
    role = models.CharField(choices=[('admin', 'Admin'), ('employee', 'Employee')], default='employee', max_length=20)
    created_at = models.DateTimeField(auto_now_add=True)
    due = models.FloatField(null=True, blank=True)
    SALARY_TYPE_CHOICES = [
        ('fixed_monthly', 'Fixed monthly'),
        ('hourly', 'Hourly'),
        ('daily_by_presence', 'Daily by presence'),
    ]
    salary_type = models.CharField(
        max_length=20,
        choices=SALARY_TYPE_CHOICES,
        default='fixed_monthly',
        help_text='Salary scheme. fixed_monthly = flat monthly amount, hourly = paid per hour on checkout, daily_by_presence = prorated monthly salary by present days.',
    )
    hourly_rate = models.FloatField(null=True,blank=True)
    overtime_rate = models.FloatField(
        null=True,
        blank=True,
        help_text='Hourly rate paid for work on off-days/holidays. Defaults to hourly_rate when unset.',
    )
    monthly_salary = models.FloatField(
        null=True,
        blank=True,
        help_text='Monthly salary amount for fixed_monthly or daily_by_presence modes.',
    )
    # How absences / short hours are deducted from a monthly salary.
    DEDUCTION_ABSENT_DAYS = 'absent_days'
    DEDUCTION_HOURLY_RATE = 'hourly_rate'
    DEDUCTION_METHOD_CHOICES = [
        (DEDUCTION_ABSENT_DAYS, 'Per absent day'),
        (DEDUCTION_HOURLY_RATE, 'Hourly rate deduction'),
    ]
    deduction_method = models.CharField(
        max_length=20,
        choices=DEDUCTION_METHOD_CHOICES,
        default=DEDUCTION_HOURLY_RATE,
        help_text=(
            'absent_days = salary / working days per absent day. hourly_rate = also deducts '
            'time short of the arrival-departure shift at salary / working days / shift hours per hour.'
        ),
    )
    DEDUCTION_DAYS_AUTO = 'auto'
    DEDUCTION_DAYS_MANUAL = 'manual'
    deduction_working_days_mode = models.CharField(
        max_length=10,
        choices=[(DEDUCTION_DAYS_AUTO, 'Auto (working days in the month)'), (DEDUCTION_DAYS_MANUAL, 'Entered value')],
        default=DEDUCTION_DAYS_AUTO,
        help_text='Working-days divisor for hourly_rate deductions.',
    )
    deduction_working_days = models.PositiveSmallIntegerField(
        null=True,
        blank=True,
        help_text='Divisor used when deduction_working_days_mode is manual (1-31).',
    )
    deduction_grace_hours = models.FloatField(
        null=True,
        blank=True,
        help_text=(
            'Short hours allowed per month before hourly_rate deduction applies; only the '
            'hours beyond it are deducted. Empty = one day (the arrival-departure shift).'
        ),
    )

    class Meta:
        ordering = ['name', 'employee_code']
        constraints = [
            models.UniqueConstraint(
                fields=['enterprise', 'employee_code'],
                name='unique_employee_code_per_enterprise',
            )
        ]

    def __str__(self) -> str:
        return f'{self.name} ({self.employee_code})'
