from django.db import models, transaction

# Create your models here.

class EmployeeTransaction(models.Model):

    employee = models.ForeignKey('enterprise.Employee', on_delete=models.CASCADE, related_name="employee_transaction")
    amount = models.FloatField()
    enterprise = models.ForeignKey('enterprise.Enterprise', on_delete=models.CASCADE, related_name="employee_transaction", null=True, blank=True)
    branch = models.ForeignKey('enterprise.Branch', on_delete=models.CASCADE, related_name="employee_transaction", null=True, blank=True)
    department = models.ForeignKey('enterprise.Department', on_delete=models.CASCADE, related_name="employee_transaction", null=True, blank=True)
    date = models.DateField()
    desc = models.CharField(max_length=255, null=True, blank=True)
    # True for the auto-posted daily work transaction of an hourly employee.
    # Manual transactions (salary paid, advance paid, etc.) leave this False so
    # the daily auto-post can be updated in place without touching manual ones.
    daily_salary = models.BooleanField(default=False)
    # True for auto-posted monthly salary transactions (fixed monthly or
    # daily-by-presence) so they can be updated in place on re-run.
    monthly_salary = models.BooleanField(default=False)
    # Auto-posted paid-leave transactions link back to the leave request so
    # they can be reversed when the leave is cancelled.
    leave_request = models.ForeignKey(
        'leave.LeaveRequest',
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name='transactions',
    )

    class Meta:
        ordering = ['-date']

    def __str__(self):
        return f"Employee Transaction {self.pk} of {self.employee.name}"

    @transaction.atomic
    def delete(self, *args, **kwargs):
        self.employee.due = round((self.employee.due or 0) - self.amount, 2)
        self.employee.save(update_fields=['due'])
        super().delete(*args, **kwargs)



