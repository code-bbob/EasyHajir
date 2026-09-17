from __future__ import annotations

from django.db import models
from django.utils import timezone

from enterprise.models import Employee, Enterprise
from attendance.date_utils import ad_to_bs


class LeaveType(models.Model):
    enterprise = models.ForeignKey(
        Enterprise,
        on_delete=models.CASCADE,
        related_name='leave_types',
    )
    name = models.CharField(max_length=255)
    code = models.CharField(max_length=64, blank=True, default='')
    description = models.TextField(blank=True, default='')
    default_days = models.FloatField(default=0, help_text='Days allocated per year (half days = 0.5).')
    is_paid = models.BooleanField(default=True)
    max_consecutive_days = models.FloatField(blank=True, null=True, help_text='Max consecutive days allowed per request.')
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name']
        constraints = [
            models.UniqueConstraint(fields=['enterprise', 'code'], name='unique_leave_type_code_per_enterprise'),
        ]

    def __str__(self) -> str:
        return f'{self.name} ({self.enterprise.name})'


class LeaveBalance(models.Model):
    enterprise = models.ForeignKey(
        Enterprise,
        on_delete=models.CASCADE,
        related_name='leave_balances',
    )
    employee = models.ForeignKey(
        Employee,
        on_delete=models.CASCADE,
        related_name='leave_balances',
    )
    leave_type = models.ForeignKey(
        LeaveType,
        on_delete=models.CASCADE,
        related_name='balances',
    )
    year = models.PositiveIntegerField(help_text='AD calendar year of the leave start date.')
    allocated_days = models.FloatField(default=0)
    used_days = models.FloatField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['employee__name', 'year']
        constraints = [
            models.UniqueConstraint(
                fields=['employee', 'leave_type', 'year'],
                name='unique_leave_balance_per_employee_type_year',
            ),
        ]

    def __str__(self) -> str:
        return f'{self.employee.name} - {self.leave_type.name} {self.year}: {self.available_days}'

    @property
    def available_days(self) -> float:
        return round(self.allocated_days - self.used_days, 2)


class LeaveRequest(models.Model):
    STATUS_CHOICES = [
        ('pending', 'Pending'),
        ('approved', 'Approved'),
        ('rejected', 'Rejected'),
        ('cancelled', 'Cancelled'),
    ]
    DURATION_CHOICES = [
        ('full', 'Full day'),
        ('am', 'Half day (morning)'),
        ('pm', 'Half day (afternoon)'),
    ]

    enterprise = models.ForeignKey(
        Enterprise,
        on_delete=models.CASCADE,
        related_name='leave_requests',
    )
    employee = models.ForeignKey(
        Employee,
        on_delete=models.CASCADE,
        related_name='leave_requests',
    )
    leave_type = models.ForeignKey(
        LeaveType,
        on_delete=models.CASCADE,
        related_name='requests',
    )
    start_date = models.DateField(db_index=True)
    start_date_bs = models.CharField(max_length=10, blank=True, null=True)
    end_date = models.DateField(db_index=True)
    end_date_bs = models.CharField(max_length=10, blank=True, null=True)
    leave_duration = models.CharField(max_length=8, choices=DURATION_CHOICES, default='full')
    days = models.FloatField(default=0, help_text='Working days consumed against balance.')
    reason = models.TextField(blank=True, default='')
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default='pending', db_index=True)
    approved_by = models.ForeignKey(
        Employee,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name='approved_leave_requests',
    )
    approved_at = models.DateTimeField(blank=True, null=True)
    rejected_reason = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-start_date', '-created_at']
        indexes = [
            models.Index(fields=['enterprise', 'status']),
            models.Index(fields=['employee', 'start_date']),
        ]

    def __str__(self) -> str:
        return f'{self.employee.name} - {self.leave_type.name} {self.start_date}..{self.end_date} ({self.status})'

    def save(self, *args, **kwargs):
        from attendance.date_utils import ad_to_bs, format_bs_date

        if self.start_date and not self.start_date_bs:
            y, m, d = ad_to_bs(self.start_date)
            self.start_date_bs = format_bs_date(y, m, d)
        if self.end_date and not self.end_date_bs:
            y, m, d = ad_to_bs(self.end_date)
            self.end_date_bs = format_bs_date(y, m, d)
        super().save(*args, **kwargs)
