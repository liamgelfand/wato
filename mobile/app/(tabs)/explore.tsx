import { View } from 'react-native'
import { ScreenShell } from '../../components/screen-shell'
import { EmptyState } from '../../components/ui/empty-state'
import { TAB_BAR_HEIGHT } from '../../theme/layout'

/** Dares land with the dares API (separate task); until then this tab is a placeholder. */
export default function DaresTab() {
  return (
    <ScreenShell title="Dares">
      <EmptyState icon="flash-outline" title="Dares are coming" body="Challenge your friends soon. For now, find people and start a group." />
      <View style={{ height: TAB_BAR_HEIGHT }} />
    </ScreenShell>
  )
}
