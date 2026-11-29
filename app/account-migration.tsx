import { useState } from 'react'
import { View, Text, TextInput, TouchableOpacity, ScrollView, Alert, StyleSheet } from 'react-native'
import { Stack, router } from 'expo-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Ionicons } from '@expo/vector-icons'
// The legacy entry point, as in Settings: the names imported from
// 'expo-file-system' itself throw in this SDK.
import * as FileSystem from 'expo-file-system/legacy'
import * as Sharing from 'expo-sharing'
import { Screen, Card, Button, Spinner } from '../components/ui'
import { migrationApi } from '../api'
import { useAuthStore } from '../store/auth'
import { useC } from '../constants/ColorContext'

// AGORA-472, mirroring web's AccountMigrationPanel (AGORA-471): moving a
// Fediverse account into this one, and moving this one out to another.
//
// What moving costs, and when it is allowed, comes from the server
// (/users/me/move) rather than being written here, so the app and the web say
// the same thing.
//
// Choosing a follow-list file from the phone's storage needs a native file
// picker this app does not have, and adding one means a new app build. So the
// list is pasted in instead, one account per line, which the server reads the
// same way as the file.

interface Alias { actor_url: string; handle: string }
interface MoveWarning { id: string; text: string }
interface MoveStatus {
  moved: boolean
  moved_to_actor_url?: string
  moved_to_handle?: string
  moved_at?: string
  can_move: boolean
  next_move_allowed_at?: string
  your_handle: string
  username: string
  warnings: MoveWarning[]
}
interface ReportRow { acct: string; result: string; detail?: string }
interface ImportReport {
  id: string
  running: boolean
  total: number
  counts: Record<string, number>
  requested: ReportRow[]
  problems: ReportRow[]
  created_at: string
  finished_at?: string
}

const errorOf = (e: any, fallback = 'Something went wrong. Try again.') =>
  e?.response?.data?.error || fallback

const formatDate = (at?: string) =>
  at ? new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : ''

const COUNT_LABELS: [string, string][] = [
  ['followed', 'Following now'],
  ['requested', 'Waiting for approval'],
  ['already', 'Already following'],
  ['skipped', 'Skipped'],
  ['not_found', 'Not found'],
  ['failed', 'Could not follow'],
  ['invalid', 'Not an address'],
  ['queued', 'Still to check'],
]

export default function AccountMigrationScreen() {
  const c = useC()
  const qc = useQueryClient()

  const { data: status, isLoading } = useQuery<MoveStatus>({
    queryKey: ['migration-move'],
    queryFn: () => migrationApi.moveStatus().then(r => r.data),
  })

  return (
    <Screen>
      <Stack.Screen options={{
        headerShown: true, headerTitle: 'Moving accounts', headerBackTitle: 'Settings',
        headerStyle: { backgroundColor: c.card }, headerTintColor: c.primary,
      }} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled">
        {isLoading ? <Spinner /> : (
          <>
            <MovingHere yourHandle={status?.your_handle} />
            <FollowList />
            <MovingAway status={status} onMoved={() => qc.invalidateQueries({ queryKey: ['migration-move'] })} />
          </>
        )}
      </ScrollView>
    </Screen>
  )
}

// ── Moving to this account ───────────────────────────────────────────────────

function MovingHere({ yourHandle }: { yourHandle?: string }) {
  const c = useC()
  const qc = useQueryClient()
  const [handle, setHandle] = useState('')
  const [err, setErr] = useState('')

  const { data } = useQuery<{ aliases: Alias[]; max: number }>({
    queryKey: ['migration-aliases'],
    queryFn: () => migrationApi.listAliases().then(r => r.data),
  })
  const aliases = data?.aliases ?? []
  const max = data?.max ?? 4

  const add = useMutation({
    mutationFn: (h: string) => migrationApi.addAlias(h),
    onSuccess: res => {
      qc.setQueryData(['migration-aliases'], res.data)
      setHandle('')
      setErr('')
    },
    onError: e => setErr(errorOf(e)),
  })
  const remove = useMutation({
    mutationFn: (actorUrl: string) => migrationApi.removeAlias(actorUrl),
    onSuccess: res => {
      qc.setQueryData(['migration-aliases'], res.data)
      setErr('')
    },
    onError: e => setErr(errorOf(e)),
  })

  return (
    <Card>
      <View style={{ padding: 16, gap: 12 }}>
        <View>
          <Text style={[s.title, { color: c.text }]}>Moving to this account</Text>
          <Text style={[s.body, { color: c.textMuted }]}>
            Bring a Mastodon or other Fediverse account here, with its followers.
          </Text>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={[s.step, { color: c.textMuted }]}>1. Add your old account below. This tells other servers it is really you.</Text>
          <Text style={[s.step, { color: c.textMuted }]}>
            2. On your old account, start a move to{' '}
            <Text selectable style={{ color: c.text, fontWeight: '700' }}>{yourHandle || 'this account'}</Text>
            . In Mastodon: Preferences, Account, Move to a different account.
          </Text>
          <Text style={[s.step, { color: c.textMuted }]}>3. Your followers move over on their own, if their server supports moving accounts.</Text>
          <Text style={[s.step, { color: c.textMuted }]}>4. Import the accounts you follow, using the list from your old account (below).</Text>
        </View>

        <View style={{ gap: 8 }}>
          <Text style={[s.label, { color: c.text }]}>Your other accounts</Text>
          {aliases.length === 0 && <Text style={[s.body, { color: c.textLight }]}>None added yet.</Text>}
          {aliases.map(a => (
            <View key={a.actor_url} style={[s.row, { backgroundColor: c.primaryBg }]}>
              <Text style={{ flex: 1, color: c.text, fontSize: 15 }}>{a.handle || a.actor_url}</Text>
              <TouchableOpacity
                onPress={() => remove.mutate(a.actor_url)}
                disabled={remove.isPending}
                accessibilityLabel={`Remove ${a.handle || a.actor_url}`}
                hitSlop={8}
              >
                <Ionicons name="close" size={20} color={c.textMuted} />
              </TouchableOpacity>
            </View>
          ))}

          {aliases.length < max && (
            <View style={{ gap: 8 }}>
              <TextInput
                style={[s.input, { color: c.text, borderColor: c.border, backgroundColor: c.card }]}
                value={handle}
                onChangeText={setHandle}
                placeholder="you@mastodon.social"
                placeholderTextColor={c.textLight}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                accessibilityLabel="Old account"
              />
              <Button
                title={add.isPending ? 'Checking...' : 'Add'}
                onPress={() => handle.trim() && add.mutate(handle.trim())}
                disabled={add.isPending || !handle.trim()}
              />
            </View>
          )}
          <Text style={[s.small, { color: c.textLight }]}>{aliases.length} of {max} used.</Text>
          {!!err && <Text style={[s.error, { color: c.red }]}>{err}</Text>}
        </View>
      </View>
    </Card>
  )
}

// ── The follow list: import and export ───────────────────────────────────────

function FollowList() {
  const c = useC()
  const qc = useQueryClient()
  const [pasted, setPasted] = useState('')
  const [err, setErr] = useState('')
  const [exporting, setExporting] = useState(false)

  const { data } = useQuery<{ import: ImportReport | null }>({
    queryKey: ['migration-import'],
    queryFn: () => migrationApi.importStatus().then(r => r.data),
    // An import runs in the background and can take minutes, so follow it.
    refetchInterval: query => (query.state.data?.import?.running ? 3000 : false),
  })
  const report = data?.import ?? null

  const upload = useMutation({
    mutationFn: async (text: string) => {
      // The upload takes a file, so the pasted list is written to one.
      const uri = FileSystem.cacheDirectory + 'following_accounts.csv'
      await FileSystem.writeAsStringAsync(uri, text)
      return migrationApi.importFollowing({ uri, name: 'following_accounts.csv', type: 'text/csv' })
    },
    onSuccess: () => {
      setPasted('')
      setErr('')
      qc.invalidateQueries({ queryKey: ['migration-import'] })
    },
    onError: e => setErr(errorOf(e, 'Upload failed. Try again.')),
  })

  const exportList = async () => {
    setExporting(true)
    try {
      const { token, instanceUrl } = useAuthStore.getState()
      const fileUri = FileSystem.cacheDirectory + 'following_accounts.csv'
      const result = await FileSystem.downloadAsync(
        `${instanceUrl}/api/federation/following/export`,
        fileUri,
        { headers: { Authorization: `Bearer ${token}` } },
      )
      if (result.status !== 200) throw new Error('Export failed')
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(result.uri, { mimeType: 'text/csv', dialogTitle: 'Save your follow list' })
      } else {
        Alert.alert('Export saved', `Your list has been saved to:\n${result.uri}`)
      }
    } catch {
      Alert.alert('Error', 'Could not export your list. Please try again.')
    } finally {
      setExporting(false)
    }
  }

  const done = report ? report.total - (report.counts.queued ?? 0) : 0

  return (
    <Card>
      <View style={{ padding: 16, gap: 14 }}>
        <View>
          <Text style={[s.title, { color: c.text }]}>Accounts you follow</Text>
          <Text style={[s.body, { color: c.textMuted }]}>
            Moving carries your followers, but not who you follow. Bring that list across.
          </Text>
        </View>

        <View style={{ gap: 8 }}>
          <Text style={[s.label, { color: c.text }]}>Import a list</Text>
          <Text style={[s.small, { color: c.textMuted }]}>
            Paste the accounts, one per line, such as alice@mastodon.social. You can paste the follows file
            from Mastodon (Preferences, Import and export, Export, Follows) as it is. Accounts that ask for
            approval will show as waiting.
          </Text>
          <TextInput
            style={[s.input, s.multiline, { color: c.text, borderColor: c.border, backgroundColor: c.card }]}
            value={pasted}
            onChangeText={t => { setPasted(t); setErr('') }}
            placeholder={'alice@mastodon.social\nbob@fosstodon.org'}
            placeholderTextColor={c.textLight}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Accounts to follow"
          />
          <Button
            title={upload.isPending ? 'Uploading...' : 'Import'}
            onPress={() => pasted.trim() && upload.mutate(pasted)}
            disabled={!pasted.trim() || upload.isPending || !!report?.running}
          />
          {!!err && <Text style={[s.error, { color: c.red }]}>{err}</Text>}
        </View>

        {report && (
          <View style={[s.report, { backgroundColor: c.primaryBg }]}>
            <Text style={{ color: c.text, fontWeight: '600', fontSize: 15 }}>
              {report.running
                ? `Importing: ${done} of ${report.total} checked`
                : `Last import: ${report.total} ${report.total === 1 ? 'account' : 'accounts'}`}
            </Text>
            <Text style={[s.small, { color: c.textLight }]}>{formatDate(report.finished_at || report.created_at)}</Text>
            {report.running && (
              <View style={[s.track, { backgroundColor: c.border }]}>
                <View style={{ height: 6, backgroundColor: c.primary, width: `${report.total ? (done / report.total) * 100 : 0}%` }} />
              </View>
            )}
            {COUNT_LABELS.filter(([k]) => (report.counts[k] ?? 0) > 0).map(([k, label]) => (
              <View key={k} style={s.countRow}>
                <Text style={{ color: c.textMuted, fontSize: 14 }}>{label}</Text>
                <Text style={{ color: c.text, fontWeight: '600', fontSize: 14 }}>{report.counts[k]}</Text>
              </View>
            ))}
            {report.requested.length > 0 && (
              <ReportList title="Waiting for approval" rows={report.requested} note="These accounts review followers. You will follow them once they accept." />
            )}
            {report.problems.length > 0 && <ReportList title="Needs a look" rows={report.problems} showDetail />}
          </View>
        )}

        <View style={{ gap: 8 }}>
          <Text style={[s.label, { color: c.text }]}>Export your list</Text>
          <Text style={[s.small, { color: c.textMuted }]}>
            Save the Fediverse accounts you follow, to import on another server.
          </Text>
          <Button title={exporting ? 'Preparing...' : 'Export list (CSV)'} variant="secondary" onPress={exportList} disabled={exporting} />
        </View>
      </View>
    </Card>
  )
}

function ReportList({ title, rows, note, showDetail }: { title: string; rows: ReportRow[]; note?: string; showDetail?: boolean }) {
  const c = useC()
  const [open, setOpen] = useState(false)
  return (
    <View style={{ marginTop: 6 }}>
      <TouchableOpacity onPress={() => setOpen(o => !o)} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Ionicons name={open ? 'chevron-down' : 'chevron-forward'} size={16} color={c.textMuted} />
        <Text style={{ color: c.text, fontWeight: '600', fontSize: 14 }}>{title} ({rows.length})</Text>
      </TouchableOpacity>
      {open && (
        <View style={{ marginTop: 4, gap: 2 }}>
          {!!note && <Text style={[s.small, { color: c.textMuted }]}>{note}</Text>}
          {rows.map((r, i) => (
            <Text key={`${r.acct}-${i}`} selectable style={{ color: c.text, fontSize: 13 }}>
              {r.acct}
              {showDetail && !!r.detail && <Text style={{ color: c.textMuted }}>: {r.detail}</Text>}
            </Text>
          ))}
        </View>
      )}
    </View>
  )
}

// ── Moving away from this account ────────────────────────────────────────────

function MovingAway({ status, onMoved }: { status?: MoveStatus; onMoved: () => void }) {
  const c = useC()
  const [handle, setHandle] = useState('')
  const [confirm, setConfirm] = useState('')
  const [err, setErr] = useState('')

  const move = useMutation({
    mutationFn: () => migrationApi.startMove(handle.trim(), confirm.trim()),
    onSuccess: () => {
      setHandle('')
      setConfirm('')
      setErr('')
      onMoved()
    },
    onError: e => setErr(errorOf(e)),
  })

  if (!status) return null

  const typedRight = confirm.trim().toLowerCase() === status.username.toLowerCase()

  return (
    <Card>
      <View style={{ padding: 16, gap: 14 }}>
        <View>
          <Text style={[s.title, { color: c.red }]}>Moving away from this account</Text>
          <Text style={[s.body, { color: c.textMuted }]}>
            Move this account to another account on the Fediverse, such as Mastodon. This account stays here
            as a redirect that points to the new one.
          </Text>
        </View>

        {status.moved && (
          <View style={[s.notice, { backgroundColor: c.primaryBg, borderColor: c.primary }]}>
            <Ionicons name="arrow-forward-circle" size={20} color={c.primary} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: c.text, fontWeight: '600', fontSize: 15 }}>
                Moved to {status.moved_to_handle || status.moved_to_actor_url}
              </Text>
              <Text style={[s.small, { color: c.textMuted }]}>
                On {formatDate(status.moved_at)}.{' '}
                {status.can_move ? 'You can move again.' : `You can move again on ${formatDate(status.next_move_allowed_at)}.`}
              </Text>
              <Text style={[s.small, { color: c.textMuted }]}>
                Keep this account. It is how other servers find out where you went.
              </Text>
              <TouchableOpacity onPress={() => router.push(`/profile/${status.username}`)}>
                <Text style={{ color: c.primary, fontSize: 13, fontWeight: '600' }}>View it</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {status.can_move && (
          <View style={{ gap: 14 }}>
            <View style={{ gap: 6 }}>
              <Text style={[s.label, { color: c.text }]}>{status.moved ? 'Move again to' : 'New account'}</Text>
              <TextInput
                style={[s.input, { color: c.text, borderColor: c.border, backgroundColor: c.card }]}
                value={handle}
                onChangeText={t => { setHandle(t); setErr('') }}
                placeholder="you@mastodon.social"
                placeholderTextColor={c.textLight}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
              />
              <Text style={[s.small, { color: c.textMuted }]}>
                First, on the new account, add{' '}
                <Text selectable style={{ color: c.text, fontWeight: '700' }}>{status.your_handle}</Text>{' '}
                as an alias (in Mastodon: Preferences, Account, Moving from a different account). The move will not
                start until it is there.
              </Text>
            </View>

            <View style={[s.warn, { borderColor: c.amber }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="warning" size={18} color={c.amber} />
                <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>Before you move</Text>
              </View>
              {status.warnings.map(w => (
                <View key={w.id} style={{ flexDirection: 'row', gap: 8 }}>
                  <Text style={{ color: c.textMuted }}>{'•'}</Text>
                  <Text style={{ flex: 1, color: c.text, fontSize: 14 }}>{w.text}</Text>
                </View>
              ))}
            </View>

            <View style={{ gap: 6 }}>
              <Text style={[s.label, { color: c.text }]}>
                Type your username, {status.username}, to confirm
              </Text>
              <TextInput
                style={[s.input, { color: c.text, borderColor: c.border, backgroundColor: c.card }]}
                value={confirm}
                onChangeText={t => { setConfirm(t); setErr('') }}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            {!!err && <Text style={[s.error, { color: c.red }]}>{err}</Text>}

            <Button
              title={move.isPending ? 'Moving...' : 'Move my account'}
              variant="danger"
              onPress={() => move.mutate()}
              disabled={move.isPending || !handle.trim() || !typedRight}
            />
          </View>
        )}
      </View>
    </Card>
  )
}

const s = StyleSheet.create({
  title: { fontSize: 18, fontWeight: '700' },
  body: { fontSize: 15, marginTop: 4 },
  label: { fontSize: 15, fontWeight: '600' },
  step: { fontSize: 14, lineHeight: 20 },
  small: { fontSize: 13, lineHeight: 18 },
  error: { fontSize: 14 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  multiline: { minHeight: 110, textAlignVertical: 'top' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  report: { borderRadius: 12, padding: 12, gap: 4 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden', marginVertical: 4 },
  countRow: { flexDirection: 'row', justifyContent: 'space-between' },
  notice: { flexDirection: 'row', gap: 10, borderRadius: 12, borderWidth: 1, padding: 12 },
  warn: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 8 },
})
