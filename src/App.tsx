import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout';
import { RequireAuth } from './components/layout/RequireAuth';
import { RoleRoute } from './components/layout/RoleRoute';
import { useSettingsStore } from './store/settingsStore';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import InvitationsPage from './pages/InvitationsPage';
import StudentsPage from './pages/StudentsPage';
import StudentDetailPage from './pages/StudentDetailPage';
import PublicStudentPage from './pages/PublicStudentPage';
import GoalsPage from './pages/GoalsPage';
import AchievementsPage from './pages/AchievementsPage';
import ReportsPage from './pages/ReportsPage';
import PaymentsPage from './pages/PaymentsPage';
import PaymentsReportPage from './pages/PaymentsReportPage';
import UnassignedStudentsPage from './pages/UnassignedStudentsPage';
import AttendancePage from './pages/AttendancePage';
import AppearancePage from './pages/AppearancePage';
import TeacherClockPage from './pages/TeacherClockPage';
import TeacherClockReportPage from './pages/TeacherClockReportPage';
import { CLOCK_PATH } from './lib/teacherClock';
import { applyAppearance } from './lib/appearance';

export default function App() {
  const darkMode = useSettingsStore((s) => s.settings.darkMode);
  const theme = useSettingsStore((s) => s.settings.theme);

  useEffect(() => {
    applyAppearance({ theme, darkMode });
  }, [darkMode, theme]);

  return (
    <BrowserRouter>
      <Routes>
        <Route path="login" element={<LoginPage />} />
        <Route path={CLOCK_PATH} element={<TeacherClockPage key="clock" />} />
        <Route path={CLOCK_PATH + '/enroll'} element={<TeacherClockPage key="enroll" enroll />} />
        <Route path="public-student/:token" element={<PublicStudentPage />} />
        <Route element={<RequireAuth />}>
          <Route element={<AppLayout />}>
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route path="dashboard" element={<DashboardPage />} />
            {/* قائمة الطلاب وملفّه والحضور: متاحة لكل الأدوار (تُخفى الأقسام التربوية عن المشرف المالي داخلياً) */}
            <Route element={<RoleRoute allow={['super_admin']} />}>
              <Route path="invitations" element={<InvitationsPage />} />
            </Route>
            <Route path="students" element={<StudentsPage />} />
            <Route path="students/:id" element={<StudentDetailPage />} />
            <Route path="attendance" element={<AttendancePage />} />
            <Route path="appearance" element={<AppearancePage />} />
            <Route path="payments-report" element={<PaymentsReportPage />} />
            {/* التلاميذ بلا أستاذ + الإسناد: المدير العام والمشرف المالي */}
            <Route element={<RoleRoute allow={['super_admin', 'supervisor']} />}>
              <Route path="unassigned-students" element={<UnassignedStudentsPage />} />
              <Route path="teacher-attendance" element={<TeacherClockReportPage />} />
            </Route>
            {/* الأهداف/الإنجاز/التقارير: الأستاذ والمدير العام فقط (لا المشرف المالي) */}
            <Route element={<RoleRoute allow={['teacher', 'super_admin']} />}>
              <Route path="goals" element={<GoalsPage />} />
              <Route path="achievements" element={<AchievementsPage />} />
              <Route path="reports" element={<ReportsPage />} />
            </Route>
            {/* تسجيل الأداءات: المشرف المالي فقط */}
            <Route element={<RoleRoute allow={['supervisor']} />}>
              <Route path="payments" element={<PaymentsPage />} />
            </Route>
            <Route path="settings" element={<Navigate to="/dashboard" replace />} />
            <Route path="memorization" element={<Navigate to="/dashboard" replace />} />
            <Route path="surahs" element={<Navigate to="/dashboard" replace />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
