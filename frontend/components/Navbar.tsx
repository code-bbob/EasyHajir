'use client';

import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/hooks/useAuth';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { LogOut, Settings, Calendar1Icon } from 'lucide-react';
import { SidebarTrigger } from './ui/sidebar';
import { useRightSidebar } from '@/hooks/useRightSidebar';

interface NavbarProps {
  title?: string;
  subtitle?: string;
  infoItems?: string[];
}

interface UserData {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  is_admin: boolean;
  employee_profile?: {
    avatar: string | null;
  } | null;
}

export function Navbar({ title = 'EasyHajir', subtitle, infoItems = [] }: NavbarProps) {
  const { user, logout } = useAuth();
  const router = useRouter();
  const { toggle: toggleRightSidebar, isOpen: isRightOpen } = useRightSidebar();

  const handleLogout = async () => {
    try {
      await logout();
      router.push('/login');
    } catch (err) {
      console.error('Logout failed:', err);
    }
  };

  const typedUser = user as UserData | null;
  const displayName = typedUser?.first_name || typedUser?.username || 'User';
  const roleStr = typedUser?.is_admin ? 'Administrator' : 'Employee';
  const avatarUrl = typedUser?.employee_profile?.avatar;

  return (
    <div className="sticky top-0 z-50 w-full border-b border-line bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="flex h-14 mt-3 w-full items-center justify-between gap-3 px-4 sm:px-6 lg:px-10">
        <div className="flex min-w-0 items-center gap-2">
          <div className="md:hidden">
            <SidebarTrigger aria-label="Toggle navigation" />
          </div>
          <span className="font-mono text-xs text-muted truncate">
            <b className="text-ink text-xl font-bold font-heading italic">{title}</b>
            {displayName && <span className="text-muted"> · Welcome, {displayName}</span>}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="hidden lg:flex items-center gap-2">
            {infoItems.slice(0, 3).map((item) => (
              <span
                key={item}
                className="rounded-full border border-line bg-card px-3 py-1 font-mono text-[0.71875rem] text-muted"
              >
                {item}
              </span>
            ))}
          </div>

          <button
            onClick={toggleRightSidebar}
            aria-pressed={isRightOpen}
            className={`hidden h-8 w-8 items-center justify-center rounded-full border lg:flex ${
              isRightOpen
                ? 'border-ochre/50 bg-ochre-soft text-ochre'
                : 'border-line bg-card text-muted hover:text-ink'
            }`}
            title={isRightOpen ? 'Close calendar' : 'Open calendar'}
          >
            <Calendar1Icon className="h-4 w-4" />
          </button>

          {user && (
            <DropdownMenu>
              <DropdownMenuTrigger className="outline-none transition-opacity hover:opacity-80">
                {avatarUrl ? (
                  <Avatar className="h-9 w-9 cursor-pointer border border-line">
                    <AvatarImage src={avatarUrl} alt={displayName} />
                    <AvatarFallback className="bg-ink text-card text-xs font-medium">
                      {displayName.charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                ) : (
                  <div className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-ink font-mono text-xs font-medium text-card">
                    {displayName.charAt(0).toUpperCase()}
                  </div>
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-56" align="end">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col space-y">
                      <p className="text-sm font-medium leading-none">{displayName}</p>
                      <p className="mt-1 text-xs leading-none text-muted-foreground">
                        {typedUser?.email || roleStr}
                      </p>
                    </div>
                  </DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="cursor-pointer" onClick={() => router.push('/settings')}>
                  <Settings className="mr-2 h-4 w-4 text-muted-foreground" />
                  <span>Settings</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={handleLogout} className="cursor-pointer text-destructive focus:text-destructive">
                  <LogOut className="mr-2 h-4 w-4" />
                  <span>Log out</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
    </div>
  );
}
