import { LogoutOutlined, MenuOutlined, UserOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Avatar, Button, Drawer, Dropdown, Grid, Layout, Menu, Typography } from 'antd';
import type { MenuProps } from 'antd';
import { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../features/auth/AuthContext';
import { RealtimeProvider } from '../features/notifications/RealtimeProvider';
import { dashboardApi } from '../api/dashboard';
import { NotificationBell } from '../components/NotificationBell';
import type { NavItem } from '../navigation';

export function ConnectedLayout(props: { nav: NavItem[]; title: string }) {
  return <RealtimeProvider><AppLayout {...props} /></RealtimeProvider>;
}

// Khung giao diện dùng chung cho chủ nhà và khách thuê: menu trái + header + nội dung
export function AppLayout({ nav, title }: { nav: NavItem[]; title: string }) {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const screens = Grid.useBreakpoint();
  const [menuOpen, setMenuOpen] = useState(false);
  const tenant = user?.role === 'TENANT';
  const desktop = Boolean(screens.lg);
  const bottomNav = !!tenant && !desktop;
  const { data: summary } = useQuery({
    queryKey: ['dashboard', undefined],
    queryFn: () => dashboardApi.summary(),
    enabled: user?.role === 'LANDLORD',
    staleTime: 60_000,
  });

  // Mục menu đang chọn = mục có path dài nhất khớp với URL hiện tại
  const selected = [...nav].sort((a, b) => b.path.length - a.path.length)
    .find((item) => [item.path, item.relatedPath].some((path) => path && (pathname === path || pathname.startsWith(`${path}/`))));
  const groups = new Map<string | undefined, NavItem[]>();
  for (const item of nav) {
    const group = groups.get(item.group) ?? [];
    group.push(item);
    groups.set(item.group, group);
  }
  const items = Array.from(groups).flatMap<NonNullable<MenuProps['items']>[number]>(([group, entries]) => {
    const links = entries.map((item) => {
      const count = item.path === '/invoices' ? summary?.overdueCount : item.path === '/maintenance' ? summary?.openMaintenanceCount : undefined;
      return {
        key: item.path,
        icon: item.icon,
        label: <Link to={item.path} aria-current={item === selected ? 'page' : undefined}>
          {item.label}{!!count && <span className="app-menu-count" aria-label={`${count} mục cần xử lý`}>{count}</span>}
        </Link>,
      };
    });
    return group ? [{ type: 'group', key: group, label: group, children: links }] : links;
  });
  const menu = (
    <nav aria-label="Điều hướng chính">
      <Menu className="app-menu" mode="inline" selectedKeys={selected ? [selected.path] : []} items={items}
        onClick={({ key, domEvent }) => {
          setMenuOpen(false);
          if (!(domEvent.target instanceof Element && domEvent.target.closest('a'))) navigate(key);
        }} />
    </nav>
  );
  const accountMenu = { items: [{ key: 'logout', icon: <LogoutOutlined />, label: 'Đăng xuất', onClick: logout }] };
  const initials = user?.fullName.trim().split(/\s+/).slice(-2).map((part) => part[0]).join('');

  return (
    <Layout style={{ minHeight: '100vh' }}>
      {desktop && (
        <Layout.Sider className="app-sidebar" width={232} theme="light">
          <div className="app-brand"><span>{title}</span><NotificationBell /></div>
          {menu}
          <Dropdown menu={accountMenu} placement="topRight" trigger={['click']}>
            <button className="app-sidebar-account" type="button" aria-label="Tài khoản">
              <Avatar size="small" icon={initials ? undefined : <UserOutlined />}>{initials}</Avatar>
              <span><strong>{user?.fullName}</strong><small>{tenant ? 'Khách thuê' : 'Chủ nhà'}</small></span>
            </button>
          </Dropdown>
        </Layout.Sider>
      )}
      <Layout className={bottomNav ? 'app-tenant-mobile' : undefined}>
        {!desktop && (
          <Layout.Header className={bottomNav && pathname === '/portal' ? 'app-header app-portal-home-header' : 'app-header'}>
            {!bottomNav && <div className="app-mobile-nav">
              <Button icon={<MenuOutlined aria-hidden />} aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>Menu</Button>
              <Typography.Text strong ellipsis>{title}</Typography.Text>
              <Drawer title={title} placement="left" size={288} open={menuOpen} onClose={() => setMenuOpen(false)}>{menu}</Drawer>
            </div>}
            <NotificationBell />
            <Dropdown menu={accountMenu} trigger={['click']}>
              <Button type="text" aria-label="Tài khoản"><Avatar size="small" icon={<UserOutlined />} /></Button>
            </Dropdown>
          </Layout.Header>
        )}
        <Layout.Content className="app-content">
          <Outlet />
        </Layout.Content>
        {bottomNav && (
          <nav className="app-bottom-nav" aria-label="Điều hướng khách thuê">
            {nav.filter((item) => !item.group).map((item) => (
              <Link key={item.path} to={item.path} aria-current={item === selected ? 'page' : undefined}>
                <span aria-hidden>{item.icon}</span>{item.label}
              </Link>
            ))}
          </nav>
        )}
      </Layout>
    </Layout>
  );
}
