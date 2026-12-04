import { LogoutOutlined, MenuOutlined, UserOutlined } from '@ant-design/icons';
import { Avatar, Button, Drawer, Dropdown, Grid, Layout, Menu, Typography } from 'antd';
import type { MenuProps } from 'antd';
import { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../features/auth/AuthContext';
import { NotificationBell } from '../components/NotificationBell';
import type { NavItem } from '../navigation';

// Khung giao diện dùng chung cho chủ nhà và khách thuê: menu trái + header + nội dung
export function AppLayout({ nav, title }: { nav: NavItem[]; title: string }) {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const screens = Grid.useBreakpoint();
  const [menuOpen, setMenuOpen] = useState(false);

  // Mục menu đang chọn = mục có path dài nhất khớp với URL hiện tại
  const selected = [...nav].sort((a, b) => b.path.length - a.path.length)
    .find((item) => pathname === item.path || pathname.startsWith(`${item.path}/`));
  const groups = new Map<string | undefined, NavItem[]>();
  for (const item of nav) {
    const group = groups.get(item.group) ?? [];
    group.push(item);
    groups.set(item.group, group);
  }
  const items = Array.from(groups).flatMap<NonNullable<MenuProps['items']>[number]>(([group, entries]) => {
    const links = entries.map((item) => ({
      key: item.path,
      icon: item.icon,
      label: <Link to={item.path} aria-current={item === selected ? 'page' : undefined}>{item.label}</Link>,
    }));
    return group ? [{ type: 'group', key: group, label: group, children: links }] : links;
  });
  const menu = (
    <nav aria-label="Điều hướng chính">
      <Menu mode="inline" selectedKeys={selected ? [selected.path] : []} items={items}
        onClick={({ key, domEvent }) => {
          setMenuOpen(false);
          if (!(domEvent.target instanceof Element && domEvent.target.closest('a'))) navigate(key);
        }} style={{ borderInlineEnd: 'none' }} />
    </nav>
  );

  return (
    <Layout style={{ minHeight: '100vh' }}>
      {screens.lg && (
        <Layout.Sider width={232} theme="light" style={{ borderInlineEnd: '1px solid #f0f0f0' }}>
          <div className="app-brand">{title}</div>
          {menu}
        </Layout.Sider>
      )}
      <Layout>
        <Layout.Header
          style={{ background: '#fff', padding: '0 16px', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 4 }}
        >
          {!screens.lg && (
            <div className="app-mobile-nav">
              <Button icon={<MenuOutlined aria-hidden />} aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>Menu</Button>
              <Typography.Text strong ellipsis>{title}</Typography.Text>
              <Drawer title={title} placement="left" size={288} open={menuOpen} onClose={() => setMenuOpen(false)}>
                {menu}
              </Drawer>
            </div>
          )}
          <NotificationBell />
          <Dropdown
            menu={{
              items: [{ key: 'logout', icon: <LogoutOutlined />, label: 'Đăng xuất', onClick: logout }],
            }}
          >
            <Button type="text" aria-label="Tài khoản">
              <Avatar size="small" icon={<UserOutlined />} /> {screens.sm && user?.fullName}
            </Button>
          </Dropdown>
        </Layout.Header>
        <Layout.Content className="app-content">
          <Outlet />
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
