import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, Users, Layers, HelpCircle, ReceiptText, CreditCard, LogOut, Menu, GraduationCap, BadgeIndianRupee, ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../store/AuthContext';
import { initials } from './common';

const TITLES = {
  '/': 'Dashboard', '/teachers': 'Teachers', '/roles': 'Roles & permissions', '/selection': 'Selection', '/questions': 'Question Bank',
  '/plans': 'Subscription Plans', '/orders': 'Orders', '/transactions': 'Transactions',
};

// The sidebar is built from the user's permissions: a teacher only sees what the Super Admin has given.
// perm: needs ANY of these permissions. admin: Super Admin only.
const SECTIONS = [
  { label: 'Main', items: [{ to: '/', icon: LayoutDashboard, text: 'Dashboard', end: true }] },
  {
    label: 'Manage',
    items: [
      { to: '/teachers', icon: Users, text: 'Teachers', admin: true },
      { to: '/roles', icon: ShieldCheck, text: 'Roles & permissions', admin: true },
      { to: '/selection', icon: Layers, text: 'Selection', perm: ['selection.view', 'selection.manage'] },
      { to: '/questions', icon: HelpCircle, text: 'Question Bank' },
      { to: '/plans', icon: BadgeIndianRupee, text: 'Plans', perm: ['plans.view', 'plans.manage'] },
    ],
  },
  {
    label: 'Payments',
    items: [
      { to: '/orders', icon: ReceiptText, text: 'Orders', perm: ['orders.view'] },
      { to: '/transactions', icon: CreditCard, text: 'Transactions', perm: ['transactions.view'] },
    ],
  },
];

export default function Layout() {
  const { user, logout, can } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const isAdmin = user.role === 'SUPER_ADMIN';
  const roleLabel = user.roleName || (isAdmin ? 'Super Admin' : 'Teacher');

  useEffect(() => setOpen(false), [pathname]);

  const visible = (it) => (it.admin ? isAdmin : it.perm ? it.perm.some((p) => can(p)) : true);

  return (
    <div className="app">
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="brand">
          <div className="logo"><GraduationCap size={22} /></div>
          <div><b>Teachers</b><small>Admin Panel</small></div>
        </div>

        {SECTIONS.map((sec) => {
          const items = sec.items.filter(visible);
          if (!items.length) return null;
          return (
            <div key={sec.label}>
              <div className="nav-label">{sec.label}</div>
              <nav className="nav">
                {items.map((it) => (
                  <NavLink key={it.to} to={it.to} end={it.end}><it.icon size={18} />{it.text}</NavLink>
                ))}
              </nav>
            </div>
          );
        })}

        <div className="side-foot">
          <div className="side-user">
            <div className="avatar">{initials(user.name)}</div>
            <div><b>{user.name}</b><small>{roleLabel}</small></div>
          </div>
          <button className="btn logout" onClick={logout}><LogOut size={16} />Logout</button>
        </div>
      </aside>
      <div className={`backdrop ${open ? 'show' : ''}`} onClick={() => setOpen(false)} />

      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen(true)} aria-label="Menu"><Menu size={18} /></button>
          <span className="crumb">{TITLES[pathname] || ''}</span>
          <span className="spacer" />
          <div className="user-chip">
            <div className="avatar sm">{initials(user.name)}</div>
            <div className="who"><b>{user.name}</b><small>{roleLabel}</small></div>
          </div>
        </header>
        <main className="content"><Outlet /></main>
      </div>
    </div>
  );
}
