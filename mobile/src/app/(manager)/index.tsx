import { StyleSheet, Text, View } from 'react-native'
import { useQuery } from '@tanstack/react-query'
import { Badge, Button, Card, ErrorState, Loader, Screen } from '@/components/ui'
import { api } from '@/api/api'
import { useAuthStore } from '@/store/auth'
import { spacing, typography, useThemedStyles, type Palette } from '@/theme'

const leadStatusLabels = {
  NEW: 'Новая',
  CONTACTED: 'Связались',
  CONVERTED: 'Зачислен',
  REJECTED: 'Отклонена',
} as const

const audienceLabels = {
  STUDENT: 'Ученик',
  PARENT: 'Родитель',
  PARTNER: 'Партнёр',
} as const

function formatTime(value: string) {
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(
    new Date(value),
  )
}

/** Кабинет менеджера: операционная сводка, новые заявки и ближайшие занятия из API. */
export default function ManagerHome() {
  const user = useAuthStore((state) => state.user)
  const logout = useAuthStore((state) => state.logout)
  const styles = useThemedStyles(makeStyles)

  const overview = useQuery({ queryKey: ['manager-overview'], queryFn: api.managerOverview })

  if (overview.isLoading) {
    return (
      <Screen>
        <Loader label="Загружаем сводку…" />
      </Screen>
    )
  }

  if (overview.isError) {
    return (
      <Screen>
        <ErrorState onRetry={() => void overview.refetch()} />
      </Screen>
    )
  }

  const data = overview.data
  if (!data) return null

  const stats = [
    { label: 'Ученики', value: data.stats.students },
    { label: 'Преподаватели', value: data.stats.teachers },
    { label: 'Активные курсы', value: data.stats.activeCourses },
    { label: 'Новые заявки', value: data.stats.newLeads },
    { label: 'Занятия сегодня', value: data.stats.lessonsToday },
    { label: 'Работ на проверке', value: data.stats.pendingHomework },
  ]

  return (
    <Screen refreshing={overview.isRefetching} onRefresh={() => void overview.refetch()}>
      <View>
        <Text style={styles.hi}>
          {user?.firstName} {user?.lastName}
        </Text>
        <Text style={styles.muted}>Менеджер платформы</Text>
      </View>

      <View style={styles.grid}>
        {stats.map((stat) => (
          <Card key={stat.label} style={styles.stat}>
            <Text style={styles.statValue}>{stat.value}</Text>
            <Text style={styles.muted}>{stat.label}</Text>
          </Card>
        ))}
      </View>

      <Card>
        <Text style={styles.cardTitle}>Последние заявки</Text>
        {data.recentLeads.length === 0 ? (
          <Text style={styles.muted}>Заявок пока нет.</Text>
        ) : (
          data.recentLeads.map((lead) => (
            <View key={lead.id} style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>{lead.name}</Text>
                <Text style={styles.muted}>
                  {lead.phone} · {audienceLabels[lead.audience]}
                </Text>
              </View>
              <Badge label={leadStatusLabels[lead.status]} tone={lead.status === 'NEW' ? 'warning' : 'neutral'} />
            </View>
          ))
        )}
      </Card>

      <Card>
        <Text style={styles.cardTitle}>Ближайшие занятия</Text>
        {data.upcoming.length === 0 ? (
          <Text style={styles.muted}>Запланированных занятий нет.</Text>
        ) : (
          data.upcoming.map((lesson) => (
            <View key={lesson.id} style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>{lesson.title}</Text>
                <Text style={styles.muted}>{lesson.course.title}</Text>
              </View>
              <Text style={styles.muted}>{formatTime(lesson.startsAt)}</Text>
            </View>
          ))
        )}
      </Card>

      <Button title="Выйти" variant="danger" onPress={() => void logout()} />
    </Screen>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    hi: { fontSize: typography.title, fontWeight: '800', color: colors.text },
    muted: { fontSize: typography.caption, color: colors.textMuted, marginTop: 2 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    stat: { flexGrow: 1, minWidth: '45%' },
    statValue: { fontSize: 26, fontWeight: '800', color: colors.primary },
    cardTitle: { fontSize: typography.h2, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
      paddingVertical: spacing.xs,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    rowText: { flex: 1 },
    rowTitle: { fontSize: typography.body, fontWeight: '600', color: colors.text },
  })
