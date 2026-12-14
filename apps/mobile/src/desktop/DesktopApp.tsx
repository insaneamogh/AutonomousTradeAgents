import { installDaybook } from './runtime';
import { NavProvider, useNav } from './nav';
import { Shell } from './Shell';
import { CouncilScreen } from './screens/Council';
import { DashboardScreen, StatusScreen } from './screens/Dashboard';
import { DecisionsScreen } from './screens/Decisions';
import { InsightsScreen } from './screens/Insights';
import { PickDetailScreen } from './screens/PickDetail';
import { PicksScreen } from './screens/Picks';
import { PositionsScreen } from './screens/Positions';
import { ReviewScreen } from './screens/Review';
import { SettingsScreen } from './screens/Settings';
import { StrategiesScreen } from './screens/Strategies';

export default function DesktopApp() {
  // Idempotent and synchronous, so the first paint is already themed
  // (no flash of unstyled canvas). Safe across Fast Refresh.
  installDaybook();

  return (
    <NavProvider>
      <Shell>
        <Route />
      </Shell>
    </NavProvider>
  );
}

function Route() {
  const { route } = useNav();
  switch (route.name) {
    case 'dashboard':
      return <DashboardScreen />;
    case 'picks':
      return <PicksScreen />;
    case 'pick':
      return <PickDetailScreen id={route.id} />;
    case 'council':
      return <CouncilScreen runId={route.runId} symbol={route.symbol} />;
    case 'positions':
      return <PositionsScreen />;
    case 'strategies':
      return <StrategiesScreen />;
    case 'decisions':
      return <DecisionsScreen initialId={route.id} />;
    case 'status':
      return <StatusScreen />;
    case 'review':
      return <ReviewScreen key={route.decisionId ?? 'review'} initialDecisionId={route.decisionId} showCalibration={route.calibration} />;
    case 'insights':
      return <InsightsScreen initialRule={route.rule} />;
    case 'settings':
      return <SettingsScreen />;
    default:
      return <DashboardScreen />;
  }
}
