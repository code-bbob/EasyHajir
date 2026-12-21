from django.urls import path

from .views import EmployeeTransactionDetailAPIView, EmployeeTransactionListAPIView, MonthlySalaryPostAPIView, MonthlySalaryPreviewAPIView, MonthlySalaryUnpostAPIView

app_name = 'transaction'

urlpatterns = [
    path('api/transactions/', EmployeeTransactionListAPIView.as_view(), name='employee_transactions'),
    path('api/transactions/<int:transaction_id>/', EmployeeTransactionDetailAPIView.as_view(), name='employee_transaction_detail'),
    path('api/salary/preview/', MonthlySalaryPreviewAPIView.as_view(), name='preview_monthly_salary'),
    path('api/salary/post-monthly/', MonthlySalaryPostAPIView.as_view(), name='post_monthly_salary'),
    path('api/salary/unpost-monthly/', MonthlySalaryUnpostAPIView.as_view(), name='unpost_monthly_salary'),
]
