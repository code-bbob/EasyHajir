from rest_framework.permissions import BasePermission


class IsEmployee(BasePermission):
    """Allow any authenticated user who has a linked Employee record."""

    def has_permission(self, request, view):
        return (
            request.user
            and request.user.is_authenticated
            and hasattr(request.user, 'employee')
            and request.user.employee is not None
        )
