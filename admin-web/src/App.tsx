import { Navigate, Route, Routes } from 'react-router-dom'
import { getSession, getToken } from './api/client'
import { Layout } from './components/Layout'
import { ApplicationsPage } from './pages/Applications'
import { AuditPage } from './pages/Audit'
import { CoinsPage } from './pages/Coins'
import { CoursesPage } from './pages/Courses'
import { DashboardPage } from './pages/Dashboard'
import { LoginPage } from './pages/Login'
import { PaymentsPage } from './pages/Payments'
import { ReviewPage } from './pages/Review'
import { SchedulePage } from './pages/Schedule'
import { ShopPage } from './pages/Shop'
import { UsersPage } from './pages/Users'

function RequireAuth({ children }: { children: React.ReactNode }) {
  if (!getToken()) return <Navigate to="/login" replace />
  return <>{children}</>
}

/** Менеджеру доступны заявки, а не административный обзор — ведём его сразу туда. */
function HomeRoute() {
  if (getSession()?.role === 'MANAGER') return <Navigate to="/applications" replace />
  return <DashboardPage />
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<HomeRoute />} />
        <Route path="applications" element={<ApplicationsPage />} />
        <Route path="users" element={<UsersPage />} />
        <Route path="courses" element={<CoursesPage />} />
        <Route path="payments" element={<PaymentsPage />} />
        <Route path="schedule" element={<SchedulePage />} />
        <Route path="review" element={<ReviewPage />} />
        <Route path="shop" element={<ShopPage />} />
        <Route path="coins" element={<CoinsPage />} />
        <Route path="audit" element={<AuditPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
