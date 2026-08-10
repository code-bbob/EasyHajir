from django.contrib import admin

from .models import EmployeeTransaction


@admin.register(EmployeeTransaction)
class EmployeeTransactionAdmin(admin.ModelAdmin):
    list_display = ['employee', 'date', 'amount', 'enterprise', 'branch', 'department']
    list_filter = ['date', 'enterprise']
    search_fields = ['employee__name', 'employee__employee_code']
    autocomplete_fields = ['employee']
