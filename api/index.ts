import axios from 'axios'
import { useAuthStore } from '../store/auth'
import { useToastStore } from '../store/toast'

// Create a dynamic axios instance that reads instanceUrl from store at call time
const api = axios.create()

api.interceptors.request.use((config) => {
  const { token, instanceUrl } = useAuthStore.getState()
  if (instanceUrl) config.baseURL = `${instanceUrl}/api`
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

api.interceptors.response.use(
  r => r,
  err => {
    if (err.response?.status === 401) {
      // AMOBILE-196: a 401 expires one account's session, not the app.
      // Drop only the account the request went out as (match on its token,
      // then its instance), promote another if that one was active, and
      // fall back to a full logout only if nothing matched.
      const store = useAuthStore.getState()
      const auth = err.config?.headers?.Authorization as string | undefined
      const bearer = auth?.replace(/^Bearer\s+/i, '')
      const baseURL = err.config?.baseURL as string | undefined
      const hit =
        store.accounts.find(a => a.token === bearer) ||
        store.accounts.find(a => baseURL && baseURL.startsWith(a.instanceUrl)) ||
        store.accounts.find(a => a.id === store.activeAccountId)
      if (hit) {
        const wasActive = hit.id === store.activeAccountId
        const hadOthers = store.accounts.length > 1
        store.removeAccount(hit.id)
        if (wasActive && hadOthers) {
          useToastStore.getState().show(`Signed out of @${hit.user.username} — the session expired`, 'error')
        }
      } else {
        store.logout()
      }
    }
    return Promise.reject(err)
  }
)

export default api

// ── Image URL helper ──────────────────────────────────────────────────────────
// Converts relative /uploads/... paths to full https:// URLs
export function imgUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined
  if (url.startsWith('http://') || url.startsWith('https://')) return url
  const { instanceUrl } = useAuthStore.getState()
  if (!instanceUrl) return url
  return `${instanceUrl}${url}`
}

// ── Auth ──────────────────────────────────────────────────────────────────────
export const authApi = {
  login:      (instanceUrl: string, username: string, password: string) =>
    axios.post(`${instanceUrl}/api/auth/login`, { username_or_email: username, password }),
  register:          (data: any)              => api.post('/auth/register', data),
  registerWithUrl:   (url: string, data: any) => axios.post(`${url}/api/auth/register`, data),
  // AMOBILE-227: the proof-of-work puzzle the register POST should carry.
  signupChallengeWithUrl: (url: string) => axios.get(`${url}/api/auth/signup-challenge`, { timeout: 15000 }),
  me:         ()                 => api.get('/auth/me'),
  meWithUrl:  (instanceUrl: string, token: string) =>
    axios.get(`${instanceUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } }),
  instance:   (baseUrl: string)  => axios.get(`${baseUrl}/api/instance`),
  changePassword: (data: any)    => api.post('/auth/change-password', data),
  // AMOBILE-184: this used to hit /auth/change-email, which the backend
  // never registered. The actual endpoint is the two-step request+verify
  // flow: this kicks it off, and the user completes it via the emailed link.
  changeEmail:    (data: any)    => api.post('/auth/request-email-change', data),
  // Pre-auth: instanceUrl isn't in the store yet, so these hit the instance
  // directly like login()/registerWithUrl() do.
  forgotPasswordWithUrl: (instanceUrl: string, email: string) =>
    axios.post(`${instanceUrl}/api/auth/forgot-password`, { email }),
  resetPasswordWithUrl:  (instanceUrl: string, token: string, newPassword: string) =>
    axios.post(`${instanceUrl}/api/auth/reset-password`, { token, new_password: newPassword }),
}

// ── Feed ──────────────────────────────────────────────────────────────────────
export const feedsApi = {
  list:   ()                      => api.get('/feeds'),
  create: (data: any)             => api.post('/feeds', data),
  get:    (id: string)            => api.get(`/feeds/${id}`),
  update: (id: string, data: any) => api.put(`/feeds/${id}`, data),
  delete: (id: string)            => api.delete(`/feeds/${id}`),
  setPinned:   (id: string, pinned: boolean) => api.put(`/feeds/${id}/pin`, { pinned }),
  reorderPins: (feed_ids: string[])          => api.put('/feeds/pins/order', { feed_ids }),
}

export const feedApi = {
  getFeed:      (offset = 0, customFeedId?: string, listId?: string) =>
    api.get('/feed', { params: { offset, ...(customFeedId ? { custom_feed_id: customFeedId } : {}), ...(listId ? { list_id: listId } : {}) } }),
  getPost:      (id: string)         => api.get(`/posts/${id}`),
  createPost:   (data: any)          => api.post('/posts', data),
  deletePost:   (id: string)         => api.delete(`/posts/${id}`),
  // AGORA-447: pin one of your own posts to the top of your profile (at most 3)
  pinPost:      (id: string)         => api.post(`/posts/${id}/pin`),
  unpinPost:    (id: string)         => api.delete(`/posts/${id}/pin`),
  editPost:     (id: string, data: { content?: string; content_warning?: string; visibility?: string; group_id?: string }) => api.patch(`/posts/${id}`, data),
  likePost:     (id: string)         => api.post(`/posts/${id}/like`),
  unlikePost:   (id: string)         => api.delete(`/posts/${id}/like`),
  reactPost:    (id: string, type: string) => api.post(`/posts/${id}/react`, { type }),
  unreactPost:  (id: string)         => api.delete(`/posts/${id}/react`),
  getReactions: (id: string)         => api.get(`/posts/${id}/reactions`),
  reactComment:   (_postId: string, commentId: string, type: string) => api.post(`/posts/${commentId}/react`, { type }),
  unreactComment: (_postId: string, commentId: string)               => api.delete(`/posts/${commentId}/react`),
  repostPost:   (id: string, data?: any) => api.post(`/posts/${id}/repost`, data || {}),
  pollVote:     (id: string, optionId: string) => api.post(`/posts/${id}/poll/vote`, { option_id: optionId }),
  pollUnvote:   (id: string) => api.delete(`/posts/${id}/poll/vote`),
  pollAddOption:(id: string, text: string) => api.post(`/posts/${id}/poll/options`, { text }),
  getComments:  (id: string)         => api.get(`/posts/${id}/comments`),
  createComment:(id: string, data: any) => api.post(`/posts/${id}/comments`, data),
  deleteComment:(postId: string, commentId: string) => api.delete(`/posts/${postId}/comments/${commentId}`),
  editComment:  (postId: string, commentId: string, content: string) => api.patch(`/posts/${postId}/comments/${commentId}`, { content }),
  getUserPosts: (username: string, params?: { offset?: number, limit?: number }) => api.get(`/users/${username}/posts`, { params }),
  // AMOBILE-186: the active half of the wall feature (approve_wall_posts is
  // already wired up in settings.tsx, but posting/reviewing had no path).
  getWall:      (username: string)   => api.get(`/users/${username}/wall`),
  getWallQueue: ()                   => api.get('/users/me/wall-queue'),
  wallApprove:  (id: string)         => api.post(`/posts/${id}/wall-approve`),
  wallReject:   (id: string)         => api.post(`/posts/${id}/wall-reject`),
  uploadMedia:  (file: any, category = 'posts') => {
    const form = new FormData()
    form.append('file', file)
    return api.post(`/media/upload?category=${category}`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  // AMOBILE-180: a 'videos' upload doesn't return a url synchronously the
  // way an image upload does — it kicks off a background transcode and
  // returns { job_id, status: 'processing' } immediately. Poll this until
  // status is 'done' (url/thumb_url) or 'failed' (error).
  getVideoJob:  (jobId: string)      => api.get(`/media/jobs/${jobId}`),
  // AGORA-443 (server side AGORA-439): upload a video with an optional trim and
  // cover frame. Times are milliseconds, the cover within the trimmed clip.
  uploadVideo:  (file: any, opts: { trimStartMs?: number; trimEndMs?: number; coverMs?: number },
                 onProgress?: (ratio: number) => void, signal?: AbortSignal) => {
    const form = new FormData()
    form.append('file', file)
    if (opts.trimStartMs != null) form.append('trim_start_ms', String(Math.max(0, Math.round(opts.trimStartMs))))
    if (opts.trimEndMs != null)   form.append('trim_end_ms',   String(Math.max(0, Math.round(opts.trimEndMs))))
    if (opts.coverMs != null)     form.append('cover_ms',      String(Math.max(0, Math.round(opts.coverMs))))
    return api.post('/media/upload?category=videos', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 0, // a big video on a slow connection takes as long as it takes
      signal,
      onUploadProgress: (e: any) => { if (onProgress && e.total) onProgress(e.loaded / e.total) },
    })
  },
  previewUrl:   (url: string)        => api.get('/preview', { params: { url } }),
  // Guest-reachable — unauthenticated, so it bypasses the `api` instance
  // (which always attaches whatever token/instanceUrl auth store currently
  // holds) and hits the given instance directly, same as authApi.instance.
  getPublicFeedWithUrl: (baseUrl: string, offset = 0) =>
    axios.get(`${baseUrl}/api/feed/public`, { params: { offset } }),
}

// ── Users ─────────────────────────────────────────────────────────────────────
export const usersApi = {
  getProfile:      (username: string) => api.get(`/users/${username}`),
  // AMOBILE-220 (server side AGORA-381): fetch a Fediverse account's profile,
  // avatar and cover again now instead of waiting for the hourly sync.
  refreshRemoteProfile: (username: string) => api.post(`/users/${username}/refresh`),
  updateProfile:   (data: any)        => api.patch('/users/me', data),
  uploadAvatar:    (file: any)        => {
    const form = new FormData()
    form.append('file', file)
    return api.post('/users/me/avatar', form, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
  uploadCover:     (file: any)        => {
    const form = new FormData()
    form.append('file', file)
    return api.post('/users/me/cover', form, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
  discover:        ()                 => api.get('/users/discover'),
  // AGORA-423: stop offering someone in Find Friends. key is the network's id
  // for them: a user id, username@instance, an actor URL, or a DID.
  dismissSuggestion: (kind: 'user' | 'peer' | 'fediverse' | 'bluesky', key: string) => api.post('/users/discover/dismiss', { kind, key }),
  mentionSearch:   (q: string)        => api.get('/users/mention-search', { params: { q } }),
  followNotifications:   (username: string) => api.post(`/users/${username}/notify`),
  unfollowNotifications: (username: string) => api.delete(`/users/${username}/notify`),
  exportData:      ()                 => api.get('/users/me/export', { responseType: 'blob' }),
  requestDeletion: ()                 => api.post('/users/me/request-deletion'),
  cancelDeletion:  ()                 => api.delete('/users/me/request-deletion'),
}

// ── Friends ───────────────────────────────────────────────────────────────────
export const friendsApi = {
  listFriends:    ()               => api.get('/friends'),
  listRequests:   ()               => api.get('/friends/requests'),
  sendRequest:    (id: string)     => api.post(`/friends/request/${id}`),
  acceptRequest:  (id: string)     => api.post(`/friends/accept/${id}`),
  declineRequest: (id: string)     => api.post(`/friends/decline/${id}`),
  // AMOBILE-174: withdraw a request you sent. For a remote addressee the
  // backend also sends the Undo(Follow) that clears it on their side.
  cancelRequest:  (id: string)     => api.delete(`/friends/request/${id}`),
  unfriend:       (id: string)     => api.delete(`/friends/${id}`),
  listFriendLists:    ()                                => api.get('/friend-groups'),
  createFriendList:   (name: string)                    => api.post('/friend-groups', { name }),
  deleteFriendList:   (groupId: string)                 => api.delete(`/friend-groups/${groupId}`),
  getFriendListMembers: (groupId: string)               => api.get(`/friend-groups/${groupId}/members`),
  addFriendToList:    (groupId: string, friendId: string) => api.post(`/friend-groups/${groupId}/members/${friendId}`),
  removeFriendFromList: (groupId: string, friendId: string) => api.delete(`/friend-groups/${groupId}/members/${friendId}`),
  // AMOBILE-216 (server side AGORA-395): one account's lists in one request,
  // and an all-or-nothing change to them. Both answer { group_ids }. Servers
  // older than that answer 404; FriendListPickerModal falls back.
  getFriendListMemberships: (friendId: string)          => api.get(`/friend-groups/memberships/${friendId}`),
  setFriendListMemberships: (friendId: string, changes: { add: string[], remove: string[] }) => api.put(`/friend-groups/memberships/${friendId}`, changes),
}

// ── Notifications ─────────────────────────────────────────────────────────────
export const notificationsApi = {
  list:            ()                   => api.get('/notifications'),
  unreadCount:     ()                   => api.get('/notifications/unread-count'),
  markRead:        (id: string)         => api.post(`/notifications/${id}/read`),
  markManyRead:    (ids: string[])      => api.post('/notifications/read-many', { ids }),
  markAllRead:     ()                   => api.post('/notifications/read-all'),
  getEmailPrefs:   ()                   => api.get('/notifications/email-preferences'),
  updateEmailPrefs:(enabled: boolean)   => api.put('/notifications/email-preferences', { email_notifications_enabled: enabled }),
}

// ── Groups ────────────────────────────────────────────────────────────────────
export const groupsApi = {
  list:           ()               => api.get('/groups'),
  listFilter:     (filter: string) => api.get('/groups', { params: { filter } }),
  get:            (slug: string)   => api.get(`/groups/${slug}`),
  getFeed:        (slug: string, page = 0) => api.get(`/groups/${slug}/feed`, { params: { page } }),
  join:           (slug: string)   => api.post(`/groups/${slug}/join`),
  leave:          (slug: string)   => api.delete(`/groups/${slug}/leave`),
  createPost:     (slug: string, data: any) => api.post(`/groups/${slug}/posts`, data),
  create:         (data: any)      => api.post('/groups', data),
  update:         (slug: string, data: any)          => api.patch(`/groups/${slug}`, data),
  delete:         (slug: string)                     => api.delete(`/groups/${slug}`),
  getMembers:     (slug: string)                     => api.get(`/groups/${slug}/members`),
  searchMembers:  (slug: string, q: string)          => api.get(`/groups/${slug}/member-search`, { params: { q } }),
  setMemberRole:  (slug: string, userId: string, role: string) => api.patch(`/groups/${slug}/members/${userId}/role`, { role }),
  removeMember:   (slug: string, userId: string)     => api.delete(`/groups/${slug}/members/${userId}`),
  addMember:      (slug: string, username: string)   => api.post(`/groups/${slug}/members/add`, { username }),
  getInvites:     (slug: string)                     => api.get(`/groups/${slug}/invites`),
  createInvite:   (slug: string)                     => api.post(`/groups/${slug}/invites`),
  deleteInvite:   (slug: string, token: string)      => api.delete(`/groups/${slug}/invites/${token}`),
  joinByInvite:   (token: string)                    => api.get(`/groups/join-by-invite/${token}`),
  requestJoin:    (slug: string)                     => api.post(`/groups/${slug}/request`),
  getRequests:    (slug: string)                     => api.get(`/groups/${slug}/requests`),
  approveRequest: (slug: string, requestId: string)  => api.post(`/groups/${slug}/requests/${requestId}/approve`),
  rejectRequest:  (slug: string, requestId: string)  => api.post(`/groups/${slug}/requests/${requestId}/reject`),
}

// ── DMs ───────────────────────────────────────────────────────────────────────
export const dmApi = {
  listConversations:  ()                    => api.get('/conversations'),
  startConversation:  (username: string, message?: string) => api.post('/conversations', { username, message }),
  getConversation:    (id: string)          => api.get(`/conversations/${id}`),
  getMessages:        (id: string)          => api.get(`/conversations/${id}/messages`),
  sendMessage:        (id: string, content: string, image_url?: string) => api.post(`/conversations/${id}/messages`, { content, image_url }),
  editMessage:        (id: string, content: string) => api.patch(`/messages/${id}`, { content }),
  deleteMessage:      (id: string)          => api.delete(`/messages/${id}`),
  markRead:           (id: string)          => api.post(`/conversations/${id}/read`),
  acceptRequest:      (id: string)          => api.post(`/conversations/${id}/accept`),
  leaveConversation:  (id: string)          => api.delete(`/conversations/${id}`),
  friendSearch:       (q: string)           => api.get('/conversations/friend-search', { params: { q } }),
  reactMessage:       (msgId: string, emoji: string) => api.post(`/messages/${msgId}/react`, { reaction: emoji }),
  unreactMessage:     (msgId: string)       => api.delete(`/messages/${msgId}/react`),
}

// ── Search ────────────────────────────────────────────────────────────────────
export const searchApi = {
  searchUsers: (q: string) => api.get('/search/users', { params: { q } }),
  searchPosts: (q: string) => api.get('/search/posts', { params: { q } }),
}

// ── Invites ───────────────────────────────────────────────────────────────────
export const inviteApi = {
  send: (email: string) => api.post('/invites/send', { email }),
}

// ── Getting started wizard (AMOBILE-202) ─────────────────────────────────────
// Server side is AGORA-387. Finishing or skipping on either web or here
// counts for both, since the state lives on the account.
export const onboardingApi = {
  complete:    () => api.post('/onboarding/complete'),
  suggestions: () => api.get('/onboarding/suggestions'),
}

// ── Draft posts (AGORA-431) ───────────────────────────────────────────────────
// data is the composer's own fields, kept as sent by the server.
export const draftsApi = {
  list:   ()                                              => api.get('/drafts'),
  create: (data: { content: string; data: any })          => api.post('/drafts', data),
  update: (id: string, data: { content: string; data: any }) => api.put(`/drafts/${id}`, data),
  remove: (id: string)                                    => api.delete(`/drafts/${id}`),
}

// ── Reels (AGORA-442; server side AGORA-438) ──────────────────────────────────
// tab is 'following' or 'discover'. cursor is the previous page's next_cursor,
// and include_viewed brings back videos already watched.
export const reelsApi = {
  list:   (params: { tab: string; cursor?: string; limit?: number; include_viewed?: boolean }) => api.get('/reels', { params }),
  viewed: (id: string) => api.post(`/reels/${id}/viewed`),
}

// ── Instance ──────────────────────────────────────────────────────────────────
export const instanceApi = {
  getInfo: () => api.get('/instance'),
}

// ── Moderation (AGORA-74) ────────────────────────────────────────────────────
export const moderationApi = {
  createReport:       (data: any)             => api.post('/reports', data),
  listReports:        (status?: string)       => api.get('/moderation/reports', { params: { status } }),
  reviewReport:       (id: string, data: any) => api.post(`/moderation/reports/${id}/review`, data),
  listModeratedUsers: (filter?: string)       => api.get('/moderation/users', { params: { filter } }),
  suspendUser:        (id: string, data: any) => api.post(`/moderation/users/${id}/suspend`, data),
  unsuspendUser:      (id: string)            => api.post(`/moderation/users/${id}/unsuspend`, {}),
  banUser:            (id: string, data: any) => api.post(`/moderation/users/${id}/ban`, data),
  unbanUser:          (id: string)            => api.post(`/moderation/users/${id}/unban`, {}),
  listInstanceBans:   ()                      => api.get('/moderation/instance-bans'),
  banInstance:        (data: any)             => api.post('/moderation/instance-bans', data),
  unbanInstance:      (id: string)            => api.delete(`/moderation/instance-bans/${id}`),
  listBlockedDIDs:    ()                      => api.get('/moderation/blocked-dids'),
  blockDID:           (data: any)             => api.post('/moderation/blocked-dids', data),
  unblockDID:         (id: string)            => api.delete(`/moderation/blocked-dids/${id}`),
}

// ── Fediverse (ActivityPub) ──────────────────────────────────────────────────
// AGORA-146: resolve a fediverse handle/URL to a preview (search), follow/
// unfollow a remote account, and list current follows. Distinct from the
// native Agora-to-Agora protocol's /federation/lookup (see AMOBILE-118) —
// this only talks to real fediverse software (Mastodon/Pleroma/etc.).
export const federationApi = {
  // AMOBILE-118: native Agora-to-Agora lookup — resolves a user@instance
  // handle via the custom Ed25519-signed protocol, distinct from
  // resolveFediverseHandle's ActivityPub ap-lookup below.
  lookupUser:               (handle: string)   => api.get('/federation/lookup', { params: { handle } }),
  resolveFediverseHandle:   (handle: string)   => api.get('/federation/ap-lookup', { params: { handle } }),
  followFediverseAccount:   (actorUrl: string) => api.post('/federation/follow', { actor_url: actorUrl }),
  unfollowFediverseAccount: (id: string)       => api.delete(`/federation/follow/${id}`),
  listFollowing:            ()                 => api.get('/federation/following'),
  // AGORA-348: the caller's own inbound followers, self-scoped only.
  listFollowers:            ()                 => api.get('/federation/followers'),
  toggleFollowNotify:       (id: string, notify: boolean) => api.put(`/federation/follow/${id}/notify`, { notify }),
  toggleShowInFeed:         (id: string, showInFeed: boolean) => api.put(`/federation/follow/${id}/show-in-feed`, { show_in_feed: showInFeed }),
  // AGORA-419: the posts a remote reply was replying to, oldest first.
  threadContext:            (postId: string) => api.get(`/federation/posts/${postId}/context`),
}

// ── AT Proto / Bluesky ─────────────────────────────────────────────────────
export const atprotoApi = {
  resolveBlueskyHandle:   (handle: string) => api.get('/atproto/lookup', { params: { handle } }),
  followBlueskyAccount:   (actor: string)  => api.post('/atproto/follow', { actor }),
  unfollowBlueskyAccount: (id: string)     => api.delete(`/atproto/follow/${id}`),
  listBlueskyFollowing:   ()               => api.get('/atproto/following'),
  // AGORA-348: the caller's own inbound followers, self-scoped only.
  listBlueskyFollowers:   ()               => api.get('/atproto/followers'),
  toggleFollowNotify:     (id: string, notify: boolean) => api.put(`/atproto/follow/${id}/notify`, { notify }),
  // AGORA-236: per-follow main-feed opt-in, mirroring federationApi's own toggleShowInFeed.
  toggleShowInFeed:       (id: string, showInFeed: boolean) => api.put(`/atproto/follow/${id}/show-in-feed`, { show_in_feed: showInFeed }),
  migrateBridgedFollow:   (apFollowingId: string) => api.post(`/atproto/bridged-follows/${apFollowingId}/migrate`),
  // AGORA-215/216: fuzzy, network-wide search — distinct from lookup's exact
  // handle/DID resolve, and from searchApi's own Agora+cached-remote search.
  searchBlueskyActors: (q: string) => api.get('/atproto/search/actors', { params: { q } }),
  searchBlueskyPosts:  (q: string) => api.get('/atproto/search/posts', { params: { q } }),
}

// ── Custom domain handles (AGORA-278) ────────────────────────────────────────
// One claim per account: the endpoints are singular and take no id.
// ── Account migration (AGORA-463, AGORA-472) ─────────────────────────────────
// Mirrors web's migrationApi. What moving costs and when it is allowed come
// from the server, so the app and the web say the same thing.
export const migrationApi = {
  listAliases:  ()                  => api.get('/users/me/aliases'),
  addAlias:     (handle: string)    => api.post('/users/me/aliases', { handle }),
  removeAlias:  (actorUrl: string)  => api.delete('/users/me/aliases', { params: { actor_url: actorUrl } }),
  moveStatus:   ()                  => api.get('/users/me/move'),
  startMove:    (handle: string, confirmUsername: string) =>
                  api.post('/users/me/move', { handle, confirm_username: confirmUsername }),
  // file is { uri, name, type }, as for every other upload from the phone.
  importFollowing: (file: any) => {
    const form = new FormData()
    form.append('file', file)
    return api.post('/federation/following/import', form, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
  importStatus: ()                  => api.get('/federation/following/import'),
}

export const customDomainApi = {
  get:     ()               => api.get('/custom-domain'),
  claim:   (domain: string) => api.post('/custom-domain', { domain }),
  verify:  ()               => api.post('/custom-domain/verify'),
  release: ()               => api.delete('/custom-domain'),
  // AMOBILE-219 (server side AGORA-361): only offered when the server says
  // single_user_domain_available, so older servers never see the call.
  useInstanceDomain: ()     => api.post('/custom-domain/use-instance-domain'),
}

// ── Instance rules ────────────────────────────────────────────────────────────
export const rulesApi = {
  list: () => api.get('/instance/rules'),
}

// ── Blocking ──────────────────────────────────────────────────────────────────
// AGORA-309: per-user, per-post timeline hiding. A client of one: it changes
// nothing for anybody else and notifies no one.
export const hiddenPostsApi = {
  list:   ()               => api.get('/hidden-posts'),
  hide:   (postId: string) => api.post(`/posts/${postId}/hide`),
  unhide: (postId: string) => api.delete(`/posts/${postId}/hide`),
}

// AGORA-429: saving a post to come back to. Private to the user; nothing is
// federated and the author is not told.
export const bookmarksApi = {
  list:   (params?: any)   => api.get('/bookmarks', { params }),
  add:    (postId: string) => api.post(`/posts/${postId}/bookmark`),
  remove: (postId: string) => api.delete(`/posts/${postId}/bookmark`),
}

// AGORA-428: words the user has muted from their timelines. days omitted or 0
// means forever.
export const keywordMutesApi = {
  list:   ()                               => api.get('/keyword-mutes'),
  add:    (keyword: string, days?: number) => api.post('/keyword-mutes', { keyword, days: days || 0 }),
  remove: (id: string)                     => api.delete(`/keyword-mutes/${id}`),
}

export const blockApi = {
  blockUser:   (username: string) => api.post(`/blocks/${username}`),
  unblockUser: (username: string) => api.delete(`/blocks/${username}`),
  listBlocked: ()                 => api.get('/blocks'),
}

// ── Admin ─────────────────────────────────────────────────────────────────────
export const adminApi = {
  getStats:       ()                             => api.get('/admin/stats'),
  listUsers:      (q?: string)                   => api.get('/admin/users', { params: { q } }),
  setRole:        (userID: string, role: string) => api.patch(`/admin/users/${userID}/role`, { role }),
  deleteUser:         (userID: string)           => api.delete(`/admin/users/${userID}`),
  resendVerification: (userID: string)           => api.post(`/admin/users/${userID}/resend-verification`),
  // Settings
  getSettings:    ()                             => api.get('/admin/settings'),
  updateSettings: (data: any)                    => api.patch('/admin/settings', data),
  // Rules
  listRules:      ()                             => api.get('/admin/rules'),
  createRule:     (data: { title: string; description?: string }) => api.post('/admin/rules', data),
  updateRule:     (id: string, data: any)        => api.patch(`/admin/rules/${id}`, data),
  deleteRule:     (id: string)                   => api.delete(`/admin/rules/${id}`),
  moveRule:       (id: string, direction: 'up' | 'down') => api.patch(`/admin/rules/${id}/move`, { direction }),
  // Custom domain handles (AGORA-286)
  listCustomDomains:   (status?: string)            => api.get('/admin/custom-domains', { params: { status } }),
  approveCustomDomain: (id: string)                 => api.post(`/admin/custom-domains/${id}/approve`),
  rejectCustomDomain:  (id: string, reason: string) => api.post(`/admin/custom-domains/${id}/reject`, { reason }),
  // Invites
  listInvites:    ()                             => api.get('/admin/invites'),
  createInvite:   ()                             => api.post('/admin/invites'),
  deleteInvite:   (id: string)                   => api.delete(`/admin/invites/${id}`),
  // Audit log
  getAuditLog:    (page = 0)                     => api.get('/admin/audit-log', { params: { page } }),
  // Federation (Agora-to-Agora peer instances)
  listInstances:   ()                            => api.get('/admin/federation/instances'),
  addInstance:     (domain: string)              => api.post('/admin/federation/instances', { domain }),
  blockInstance:   (id: string)                  => api.post(`/admin/federation/instances/${id}/block`),
  unblockInstance: (id: string)                  => api.post(`/admin/federation/instances/${id}/unblock`),
  // AMOBILE-176: removing a peer without blocking it (AGORA-320), and the
  // per-peer timeline exchange (AGORA-322).
  disconnectInstance:  (id: string)              => api.delete(`/admin/federation/instances/${id}`),
  setInstanceTimeline: (id: string, enabled: boolean) => api.put(`/admin/federation/instances/${id}/timeline`, { enabled }),
  // Storage / orphaned media
  scanOrphans:    ()                             => api.get('/admin/media/orphans'),
  // AGORA-444: uploads on disk, video apart from images
  mediaStorage:   ()                             => api.get('/admin/media/storage'),
  deleteOrphans:  ()                             => api.delete('/admin/media/orphans'),
  // Remote media cache (AMOBILE-213, from web's AGORA-380/381)
  getRemoteMediaCache:    ()          => api.get('/admin/media/remote-cache'),
  updateRemoteMediaCache: (data: any) => api.put('/admin/media/remote-cache', data),
  pruneRemoteMediaCache:  ()          => api.post('/admin/media/remote-cache/prune'),
  clearRemoteMediaCache:  ()          => api.delete('/admin/media/remote-cache'),
  refreshRemoteProfiles:  ()          => api.post('/admin/federation/refresh-profiles'),
  // Fediverse relays (AMOBILE-134)
  listRelays:   ()                 => api.get('/admin/relays'),
  addRelay:     (inboxUrl: string) => api.post('/admin/relays', { inbox_url: inboxUrl }),
  enableRelay:  (id: string)       => api.post(`/admin/relays/${id}/enable`),
  disableRelay: (id: string)       => api.post(`/admin/relays/${id}/disable`),
  deleteRelay:  (id: string)       => api.delete(`/admin/relays/${id}`),
}

// ── Admin: Page moderation ────────────────────────────────────────────────────
export const adminPagesApi = {
  verify:  (slug: string, verified: boolean) => api.patch(`/admin/pages/${slug}/verify`,  { verified }),
  feature: (slug: string, featured: boolean) => api.patch(`/admin/pages/${slug}/feature`, { featured }),
}

// ── Pages ─────────────────────────────────────────────────────────────────────
export const pagesApi = {
  list:         (featured?: boolean)           => api.get('/pages', { params: featured ? { featured: true } : {} }),
  mine:         ()                             => api.get('/pages/mine'),
  get:          (slug: string)                 => api.get(`/pages/${slug}`),
  create:       (data: any)                    => api.post('/pages', data),
  update:       (slug: string, data: any)      => api.patch(`/pages/${slug}`, data),
  delete:       (slug: string)                 => api.delete(`/pages/${slug}`),
  subscribe:    (slug: string)                 => api.post(`/pages/${slug}/subscribe`),
  unsubscribe:  (slug: string)                 => api.delete(`/pages/${slug}/subscribe`),
  getFeed:      (slug: string, page = 0)       => api.get(`/pages/${slug}/feed`, { params: { page } }),
  getMembers:   (slug: string)                 => api.get(`/pages/${slug}/members`),
  inviteMember: (slug: string, data: any)      => api.post(`/pages/${slug}/members`, data),
  acceptInvite: (slug: string)                 => api.post(`/pages/${slug}/members/accept`),
  setMemberRole:(slug: string, userId: string, role: string) =>
                                                  api.patch(`/pages/${slug}/members/${userId}/role`, { role }),
  removeMember: (slug: string, userId: string) => api.delete(`/pages/${slug}/members/${userId}`),
  getAnalytics: (slug: string)                 => api.get(`/pages/${slug}/analytics`),
  createPost:   (slug: string, data: any)      => api.post(`/pages/${slug}/posts`, data),
  search:       (q: string, page = 0)          => api.get('/search/pages', { params: { q, page } }),
}

// ── Feed Interactions ─────────────────────────────────────────────────────────
export const interactionsApi = {
  track: (data: any) => api.post('/feed/interactions', data),
  reset: ()          => api.delete('/feed/interactions'),
}

// ── Group mention search ──────────────────────────────────────────────────────
export const groupMentionApi = {
  search: (q: string) => api.get('/groups/mention-search', { params: { q } }),
}

// ── Poll voters ───────────────────────────────────────────────────────────────
export const pollApi = {
  getVoters: (postId: string) => api.get(`/posts/${postId}/poll/voters`),
}

// ── Waitlist ──────────────────────────────────────────────────────────────────
export const waitlistApi = {
  list:    ()            => api.get('/admin/waitlist'),
  approve: (id: string)  => api.post(`/admin/waitlist/${id}/approve`),
  // AMOBILE-181: rejection is a DELETE on the waitlist entry itself, not a
  // POST to a /reject sub-path (which the backend never registered) — matches
  // the web client and the actual backend route (internal/admin/admin.go).
  reject:  (id: string)  => api.delete(`/admin/waitlist/${id}`),
}

// ── Albums ────────────────────────────────────────────────────────────────────
export const albumsApi = {
  list:         ()                               => api.get('/albums'),
  create:       (data: { name: string; description?: string }) => api.post('/albums', data),
  get:          (id: string)                     => api.get(`/albums/${id}`),
  update:       (id: string, data: any)          => api.patch(`/albums/${id}`, data),
  delete:       (id: string)                     => api.delete(`/albums/${id}`),
  addPhoto:     (id: string, data: { url: string; caption?: string }) => api.post(`/albums/${id}/photos`, data),
  updatePhoto:  (albumId: string, photoId: string, data: any) => api.patch(`/albums/${albumId}/photos/${photoId}`, data),
  deletePhoto:  (albumId: string, photoId: string) => api.delete(`/albums/${albumId}/photos/${photoId}`),
  getUserAlbums:(username: string)               => api.get(`/users/${username}/albums`),
}
