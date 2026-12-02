import { useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import * as WebBrowser from 'expo-web-browser'
import { router, useLocalSearchParams } from 'expo-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type VideoJoinInfo } from '@/api/api'
import { Badge, Button, Card, Loader, Screen, Title } from '@/components/ui'
import { colors, spacing, typography } from '@/theme'

/**
 * Занятие проходит в LiveDigital: сервер выдаёт одноразовую ссылку на комнату,
 * приложение открывает её в системном браузере. Нативных медиамодулей не нужно,
 * поэтому экран работает и в Expo Go.
 */
export default function VideoScreen() {
  const { scheduleId } = useLocalSearchParams<{ scheduleId: string }>()
  const [connection, setConnection] = useState<VideoJoinInfo | null>(null)
  const [recordingId, setRecordingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const queryClient = useQueryClient()

  const statusQuery = useQuery({ queryKey: ['video-status'], queryFn: api.videoStatus })
  const join = useMutation({
    mutationFn: () => api.videoJoin(String(scheduleId)),
    onSuccess: async (data) => {
      setError(null)
      setConnection(data)
      await openRoom(data.joinUrl)
    },
    onError: (mutationError) => setError(readError(mutationError, 'Не удалось подключиться к занятию')),
  })
  const leave = useMutation({ mutationFn: (roomId: string) => api.videoLeave(roomId) })

  const openRoom = async (url: string) => {
    try {
      await WebBrowser.openBrowserAsync(url)
    } catch (browserError) {
      setError(readError(browserError, 'Не удалось открыть комнату занятия'))
    }
  }

  const handleExit = async () => {
    if (connection) await leave.mutateAsync(connection.roomId).catch(() => undefined)
    setConnection(null)
    setRecordingId(null)
    router.back()
  }

  const toggleRecording = async () => {
    if (!connection) return
    setBusy(true)
    try {
      if (recordingId) {
        await api.videoStopRecording(connection.roomId, recordingId)
        setRecordingId(null)
        Alert.alert('Запись остановлена', 'Ссылка на запись появится после обработки на стороне LiveDigital.')
      } else {
        const recording = await api.videoStartRecording(connection.roomId)
        setRecordingId(recording.id)
        Alert.alert('Запись началась', 'Предупредите участников: запись ведётся в облаке LiveDigital.')
      }
    } catch (recordingError) {
      Alert.alert('Запись недоступна', readError(recordingError, 'Не удалось управлять записью'))
    } finally {
      setBusy(false)
    }
  }

  const endLesson = () => {
    if (!connection) return
    Alert.alert('Завершить занятие?', 'Участники будут отключены, посещаемость сохранится.', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Завершить',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.videoEnd(connection.roomId)
            void queryClient.invalidateQueries({ queryKey: ['schedule'] })
            setRecordingId(null)
            setConnection(null)
            router.back()
          } catch (endError) {
            Alert.alert('Ошибка', readError(endError, 'Не удалось завершить занятие'))
          }
        },
      },
    ])
  }

  if (connection) {
    return (
      <Screen>
        <Title>{connection.schedule.title}</Title>
        <Card>
          <Text style={styles.cardTitle}>Занятие открыто в браузере</Text>
          <Text style={styles.muted}>
            Комната LiveDigital работает в отдельном окне браузера. Камера, микрофон и демонстрация экрана включаются
            там же. Вернитесь в приложение, чтобы завершить занятие или управлять записью.
          </Text>
          <View style={styles.row}>
            <Badge label={connection.course.title} tone="neutral" />
            <Badge label={connection.isModerator ? 'Преподаватель' : 'Ученик'} tone="primary" />
            {recordingId ? <Badge label="● Идёт запись" tone="danger" /> : null}
          </View>
          <Text style={styles.muted}>
            {connection.teacher} · {formatWindow(connection.schedule.startsAt, connection.schedule.endsAt)}
          </Text>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Button
            title="Открыть занятие снова"
            onPress={() => void openRoom(connection.joinUrl)}
            style={{ marginTop: spacing.md }}
          />
        </Card>

        {connection.isModerator ? (
          <Card>
            <Text style={styles.cardTitle}>Управление занятием</Text>
            <Button
              title={recordingId ? 'Остановить запись' : 'Начать запись'}
              variant="secondary"
              onPress={() => void toggleRecording()}
              disabled={busy}
              style={{ marginTop: spacing.sm }}
            />
            <Button title="Завершить занятие" variant="secondary" onPress={endLesson} style={{ marginTop: spacing.sm }} />
          </Card>
        ) : null}

        <Button title="Выйти" onPress={() => void handleExit()} style={{ marginTop: spacing.sm }} />
      </Screen>
    )
  }

  return (
    <Screen>
      <Title>Онлайн-занятие</Title>

      {statusQuery.isLoading ? <Loader /> : null}

      {statusQuery.data && !statusQuery.data.enabled ? (
        <Card>
          <Text style={styles.cardTitle}>Видеозанятия ещё не подключены</Text>
          <Text style={styles.muted}>
            Сервер не настроен на работу с LiveDigital. Администратору нужно задать LIVEDIGITAL_PERSONAL_TOKEN и
            LIVEDIGITAL_SPACE_ID, после чего занятия станут доступны без обновления приложения.
          </Text>
        </Card>
      ) : null}

      {statusQuery.data?.enabled ? (
        <Card>
          <Text style={styles.cardTitle}>Проверка перед подключением</Text>
          <Text style={styles.muted}>
            Приложение откроет комнату LiveDigital в браузере. Камеру и микрофон можно выключить в любой момент на
            экране занятия, разрешение браузер спросит при входе.
          </Text>
          <View style={styles.row}>
            <Badge label="Камера" tone="primary" />
            <Badge label="Микрофон" tone="primary" />
            <Badge label="Чат занятия" tone="neutral" />
          </View>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Button
            title={join.isPending ? 'Подключение…' : 'Войти в занятие'}
            onPress={() => join.mutate()}
            disabled={join.isPending}
            style={{ marginTop: spacing.md }}
          />
        </Card>
      ) : null}
    </Screen>
  )
}

function formatWindow(startsAt: string, endsAt: string): string {
  const format = (value: string) =>
    new Date(value).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  return `${format(startsAt)}–${format(endsAt)}`
}

function readError(error: unknown, fallback: string): string {
  if (error && typeof error === 'object' && 'response' in error) {
    const response = (error as { response?: { data?: { error?: { message?: string } } } }).response
    const message = response?.data?.error?.message
    if (message) return message
  }
  if (error instanceof Error && error.message) return error.message
  return fallback
}

const styles = StyleSheet.create({
  cardTitle: { fontSize: typography.h2, fontWeight: '700', color: colors.text },
  muted: { fontSize: typography.caption, color: colors.textMuted, marginTop: spacing.xs },
  row: { flexDirection: 'row', gap: spacing.xs, marginTop: spacing.sm, flexWrap: 'wrap' },
  error: { color: colors.danger, fontSize: typography.caption, marginTop: spacing.sm },
})
