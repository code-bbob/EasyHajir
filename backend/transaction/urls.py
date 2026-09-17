from django.urls import path

from .views import EmployeeTransactionDetailAPIView, EmployeeTransactionListAPIView, MonthlySalaryPostAPIView

app_name = 'transaction'

urlpatterns = [
    path('api/transactions/', EmployeeTransactionListAPIView.as_view(), name='employee_transactions'),
    path('api/transactions/<int:transaction_id>/', EmployeeTransactionDetailAPIView.as_view(), name='employee_transaction_detail'),
    path('api/salary/post-monthly/', MonthlySalaryPostAPIView.as_view(), name='post_monthly_salary'),
]
