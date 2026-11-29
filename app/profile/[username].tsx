import { useEffect } from 'react'
import { View, Text, ScrollView, TouchableOpacity, Image, RefreshControl, Alert, Linking, StyleSheet } from 'react-native'
import { useLocalSearchParams, router, Stack } from 'expo-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Ionicons } from '@expo/vector-icons'
import { Screen, Spinner, Avatar, LinkedText, renderName } from '../../components/ui'
import PostCard from '../../components/PostCard'
import { usersApi, friendsApi, dmApi, imgUrl, blockApi, moderationApi, albumsApi, federationApi, atprotoApi } from '../../api'
import { useAuthStore } from '../../store/auth'
import { useBlockStore } from '../../store/blocks'
import { useC } from '../../constants/ColorContext'
import { handle } from '../../utils/handle'
import CustomHandle from '../../components/CustomHandle'
import ProfilePostsFooter from '../../components/ProfilePostsFooter'
import { useProfilePosts } from '../../utils/useProfilePosts'

export default function ProfileViewScreen() {
  const c = useC()
  const { username } = useLocalSearchParams<{ username: string }>()
  const { user: me } = useAuthStore()
  const { addBlock, removeBlock, isBlocked } = useBlockStore()
  const qc = useQueryClient()

  const { data: profile, isLoading, error, refetch, isRefetching } = useQuery({
    queryKey: ['profile', username],
    queryFn: () => usersApi.getProfile(username!).then(r => r.data),
    // AGORA-426: always asked again on open. Whether there's a block between
    // the two accounts can change from anywhere (web, another phone, the other
    // account), and within the app's default 30 seconds a reopened profile
    // showed the copy from before it, block state and all.
    staleTime: 0,
  })
  // AGORA-426: a refetch that fails leaves the last good copy in place, so a
  // profile that has since become "not found" kept showing. A 404 is the
  // answer, whatever was loaded before it.
  const notFound = (error as any)?.response?.status === 404

  const isSelf = me?.username === username
  const status = profile?.friend_status
  const canSeeTimeline = isSelf || (!profile?.hide_timeline && (!profile?.profile_private || status === 'accepted'))

  const { posts, pinnedPosts, onScroll: onPostsScroll, loadMore: loadMorePosts, isFetchingNextPage: loadingMorePosts, loadMoreFailed: morePostsFailed } =
    useProfilePosts(username, !!profile && canSeeTimeline)

  const { data: albumsData } = useQuery({
    queryKey: ['user-albums', username],
    queryFn: () => {
      if (isSelf) return albumsApi.list().then(r => r.data)
      return albumsApi.getUserAlbums(username!).then(r => r.data)
    },
    enabled: !!profile,
  })
  const albumCount: number = albumsData?.albums?.length ?? albumsData?.length ?? 0
  const showAlbums = isSelf || albumCount > 0

  const inv = () => {
    qc.invalidateQueries({ queryKey: ['profile', username] })
    qc.invalidateQueries({ queryKey: ['friends'] })
    qc.invalidateQueries({ queryKey: ['requests'] })
  }
  // AMOBILE-220, mirroring web: re-fetch a remote account now, for when its
  // name, avatar or cover look out of date.
  const refreshRemote = useMutation({
    mutationFn: () => usersApi.refreshRemoteProfile(username!),
    onSuccess: inv,
    onError: () => Alert.alert("Couldn't refresh", "Couldn't reach their server. Try again later."),
  })
  const sendReq  = useMutation({
    mutationFn: () => friendsApi.sendRequest(profile!.id),
    onSuccess: inv,
    onError: (e: any) => Alert.alert('Error', e.response?.data?.error || 'Could not send friend request'),
  })
  const accept   = useMutation({ mutationFn: () => friendsApi.acceptRequest(profile!.id), onSuccess: inv })
  const cancelReq = useMutation({
    mutationFn: () => friendsApi.cancelRequest(profile!.id),
    onSuccess: inv,
    onError: (e: any) => Alert.alert('Error', e.response?.data?.error || 'Could not cancel the request'),
  })
  const unfriend = useMutation({ mutationFn: () => friendsApi.unfriend(profile!.id), onSuccess: inv })
  const startDM  = useMutation({
    mutationFn: () => dmApi.startConversation(username!),
    onSuccess: (res) => router.push(`/conversation/${res.data.id}`)
  })

  // AGORA-167: fediverse accounts have no friending concept, so follow/notify
  // (ap_following) is the equivalent, surfaced here instead of Add friend.
  //
  // AMOBILE-172: an actor URL no longer identifies one. This read
  // `!!ap_actor_url`, which was right while only Mastodon-style accounts had
  // one; since AGORA-329 moved friend requests onto ActivityPub and AGORA-330
  // removed the legacy transport, every remote Agora user has one too. So a
  // friend on another Agora instance was being classified as a fediverse
  // account and offered Follow, with no way to friend them at all, and a follow
  // is not a substitute: friendship is what carries friends-only posts, list
  // audiences and direct messages.
  //
  // can_friend (AGORA-334) is the backend answering the question directly,
  // because the client genuinely cannot derive it. A remote Agora account then
  // falls through to the same branch a local one takes, which is the point:
  // they are a friend on another instance, not a different kind of thing.
  const canFriend = !!(profile as any)?.can_friend
  const isFediverse = !!(profile as any)?.ap_actor_url && !canFriend
  const followFed = useMutation({
    mutationFn: () => federationApi.followFediverseAccount((profile as any).ap_actor_url),
    onSuccess: inv,
    onError: (e: any) => Alert.alert('Error', e.response?.data?.error || 'Could not follow this account'),
  })
  const unfollowFed = useMutation({
    mutationFn: () => federationApi.unfollowFediverseAccount((profile as any).follow_id),
    onSuccess: inv,
  })
  const toggleFedNotify = useMutation({
    mutationFn: () => federationApi.toggleFollowNotify((profile as any).follow_id, !(profile as any)?.follow_notify),
    onSuccess: inv,
  })

  // AGORA-234: native Bluesky accounts have no friending concept either —
  // follow/notify (at_following) is the equivalent, same as the fediverse
  // block above but against the AT Proto endpoints. profile.username is the
  // account's Bluesky handle for these rows (getOrCreateRemoteATUser stores
  // the handle as the username), so it doubles as the "actor" to follow.
  const isBluesky = (profile as any)?.remote_instance === 'bsky.app'
  const followBsky = useMutation({
    mutationFn: () => atprotoApi.followBlueskyAccount(username!),
    onSuccess: inv,
    onError: (e: any) => Alert.alert('Error', e.response?.data?.error || 'Could not follow this account'),
  })
  const unfollowBsky = useMutation({
    mutationFn: () => atprotoApi.unfollowBlueskyAccount((profile as any).follow_id),
    onSuccess: inv,
  })
  const toggleBskyNotify = useMutation({
    mutationFn: () => atprotoApi.toggleFollowNotify((profile as any).follow_id, !(profile as any)?.follow_notify),
    onSuccess: inv,
  })

  // AMOBILE-171: this account gates follows behind manual approval and the
  // viewer isn't through that gate yet. Fediverse only, since AT Proto has no
  // follow-approval mechanism. `following` means accepted rather than merely
  // requested, and a mutual follow clears the lock just as an Accept does:
  // either way no gate is left standing between the two accounts.
  const followPending = !!(profile as any)?.follow_pending
  const showLock = isFediverse && !isSelf
    && !!(profile as any)?.manually_approves_followers
    && !(profile as any)?.following && !(profile as any)?.follows_back

  const notifying = !!(profile as any)?.post_notifications_enabled
  const followNotif = useMutation({
    mutationFn: () => notifying
      ? usersApi.unfollowNotifications(username!)
      : usersApi.followNotifications(username!),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['profile', username] }),
    onError: () => Alert.alert('Error', 'Could not update notification settings'),
  })

  // AGORA-426: the server says whether the viewer blocked this account. This
  // read only the device's own list, which knew nothing of a block made on web
  // or another phone and kept one undone elsewhere. The list is still what the
  // feed filters on, so it follows the server here.
  const blocked = !!(profile as any)?.is_blocked
  useEffect(() => {
    if (!profile?.id) return
    if (blocked) addBlock(profile.id)
    else if (isBlocked(profile.id)) removeBlock(profile.id)
  }, [profile?.id, blocked])

  // A block or unblock changes what the notifications list and count show.
  const invBlock = () => {
    qc.invalidateQueries({ queryKey: ['profile', username] })
    qc.invalidateQueries({ queryKey: ['notifications'] })
    qc.invalidateQueries({ queryKey: ['unread-count'] })
  }

  const blockUser = useMutation({
    mutationFn: async () => {
      await blockApi.blockUser(username)
      // Notify developer automatically per Apple guideline 1.2
      await moderationApi.createReport({
        reported_user_id: profile!.id,
        violation_type: 'harassment',
        details: 'User blocked by another user.',
      }).catch(() => {})
    },
    onSuccess: () => {
      addBlock(profile!.id)
      invBlock()
      Alert.alert('User blocked', `@${username} has been blocked and removed from your feed.`)
      router.back()
    },
    onError: () => Alert.alert('Error', 'Could not block user. Please try again.'),
  })

  const unblockUser = useMutation({
    mutationFn: () => blockApi.unblockUser(username),
    onSuccess: () => {
      removeBlock(profile!.id)
      invBlock()
      Alert.alert('Unblocked', `@${username} has been unblocked.`)
    },
    onError: () => Alert.alert('Error', 'Could not unblock user. Please try again.'),
  })

  if (isLoading) return <Screen><Spinner /></Screen>
  if (!profile || notFound) return (
    <Screen>
      {/* A header, so there's a Back button out of here. */}
      <Stack.Screen options={{
        headerShown: true,
        headerTitle: '',
        headerBackTitle: 'Back',
        headerStyle: { backgroundColor: c.card },
        headerTintColor: c.primary,
      }} />
      <Text style={{ textAlign: 'center', marginTop: 80, color: c.textMuted }}>User not found</Text>
    </Screen>
  )

  // AGORA-426: an account the viewer blocked shows who it is and Unblock, and
  // nothing else, the same as web.
  if (blocked && !isSelf) return (
    <Screen>
      <Stack.Screen options={{
        headerShown: true,
        headerTitle: profile.display_name || username,
        headerBackTitle: 'Back',
        headerStyle: { backgroundColor: c.card },
        headerTintColor: c.primary,
      }} />
      <View style={s.blockedWrap}>
        <Avatar url={profile.avatar_url} name={profile.display_name || profile.username} size={72} />
        <Text style={[s.name, { color: c.text, marginTop: 10, textAlign: 'center' }]}>
          {profile.display_name ? renderName(profile.display_name, profile.emojis) : profile.username}
        </Text>
        <Text style={[s.username, { color: c.textMuted }]}>{handle(profile.username, (profile as any).is_remote, (profile as any).remote_instance)}</Text>
        <Text style={[s.blockedText, { color: c.textMuted }]}>
          You blocked this account. You won't see its posts or notifications, and it can't see your profile or contact you here.
        </Text>
        <TouchableOpacity
          onPress={() => Alert.alert('Unblock user?', `@${username} will be able to appear in your feed again.`, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Unblock', onPress: () => unblockUser.mutate() },
          ])}
          disabled={unblockUser.isPending}
          style={[s.actionBtn, { borderColor: c.border, marginTop: 16 }]}
        >
          <Ionicons name="remove-circle-outline" size={15} color={c.textMuted} />
          <Text style={[s.actionBtnText, { color: c.textMuted }]}>Unblock</Text>
        </TouchableOpacity>
      </View>
    </Screen>
  )

  return (
    <Screen>
      <Stack.Screen options={{
        headerShown: true,
        headerTitle: profile.display_name || username,
        headerBackTitle: 'Back',
        headerStyle: { backgroundColor: c.card },
        headerTintColor: c.primary,
      }} />
      <ScrollView
        onScroll={onPostsScroll}
        scrollEventThrottle={200}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor={c.primary} />}
      >

        {/* AGORA-472: an account that moved says where, and links there. A friend
            of an Agora account asks the new one from its own profile. */}
        {(profile as any).moved_to_actor_url ? (
          <TouchableOpacity
            onPress={() => (profile as any).moved_to_username
              ? router.push(`/profile/${(profile as any).moved_to_username}`)
              : Linking.openURL((profile as any).moved_to_actor_url)}
            style={[s.movedBanner, { backgroundColor: c.primaryBg, borderColor: c.primary }]}
          >
            <Ionicons name="arrow-forward-circle" size={22} color={c.primary} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>
                {isSelf ? 'You moved this account' : `${profile.display_name || profile.username} has moved`}
              </Text>
              <Text style={{ color: c.textMuted, fontSize: 14, marginTop: 2 }}>
                {isSelf ? 'It now points to ' : 'Find them at '}
                <Text style={{ color: c.primary, fontWeight: '600' }}>
                  {(profile as any).moved_to_username || (profile as any).moved_to_handle || (profile as any).moved_to_actor_url}
                </Text>
              </Text>
              {!isSelf && (
                <Text style={{ color: c.textLight, fontSize: 12, marginTop: 4 }}>
                  Friendships do not move. If you were friends, send a friend request to the new account.
                </Text>
              )}
            </View>
          </TouchableOpacity>
        ) : null}

        {/* Cover */}
        <View style={[s.cover, { backgroundColor: c.primaryBg }]}>
          {profile.cover_url
            ? <Image source={{ uri: imgUrl(profile.cover_url) }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
            : null}
        </View>

        {/* Profile card */}
        <View style={[s.profileCard, { backgroundColor: c.card }]}>
          <View style={s.avatarRow}>
            <View style={[s.avatarBorder, { borderColor: c.card }]}>
              <Avatar url={profile.avatar_url} name={profile.display_name || profile.username} size={72} locked={showLock} />
            </View>
            {!isSelf && (
              <View style={s.actions}>
                {isFediverse ? (
                  <>
                    {/* AMOBILE-171: three states, not two. A follow of a locked
                        account sits un-Accepted for as long as its owner takes
                        to approve it, and collapsing that into "not following"
                        left the button showing Follow again on tap, as though
                        nothing had been sent. Tapping through withdraws the
                        request, which is the same unfollow call. */}
                    <TouchableOpacity
                      onPress={() => (profile as any).following || followPending
                        ? Alert.alert(
                            followPending ? 'Withdraw request?' : 'Unfollow?',
                            followPending
                              ? `Withdraw your follow request to ${profile.display_name}?`
                              : `Unfollow ${profile.display_name}?`,
                            [
                              { text: 'Cancel', style: 'cancel' },
                              { text: followPending ? 'Withdraw' : 'Unfollow', style: 'destructive', onPress: () => unfollowFed.mutate() },
                            ])
                        : followFed.mutate()}
                      disabled={followFed.isPending || unfollowFed.isPending}
                      style={[s.actionBtn, (profile as any).following || followPending
                        ? { borderColor: c.border }
                        : { borderColor: c.primary, backgroundColor: c.primary }]}
                    >
                      <Ionicons
                        name={(profile as any).following ? 'checkmark' : followPending ? 'time-outline' : 'person-add-outline'}
                        size={15}
                        color={(profile as any).following || followPending ? c.textMd : c.onPrimary}
                      />
                      <Text style={[s.actionBtnText, { color: (profile as any).following || followPending ? c.textMd : 'white' }]}>
                        {(profile as any).following ? 'Following' : followPending ? 'Requested' : 'Follow'}
                      </Text>
                    </TouchableOpacity>
                    {(profile as any).following && (
                      <TouchableOpacity
                        onPress={() => toggleFedNotify.mutate()}
                        disabled={toggleFedNotify.isPending}
                        style={[s.actionBtn, { borderColor: (profile as any).follow_notify ? c.primary : c.border, backgroundColor: (profile as any).follow_notify ? c.primaryBg : 'transparent' }]}
                      >
                        <Ionicons
                          name={(profile as any).follow_notify ? 'notifications' : 'notifications-outline'}
                          size={15}
                          color={(profile as any).follow_notify ? c.primary : c.textMuted}
                        />
                        <Text style={[s.actionBtnText, { color: (profile as any).follow_notify ? c.primary : c.textMuted }]}>
                          {(profile as any).follow_notify ? 'Notifying' : 'Notify'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </>
                ) : isBluesky ? (
                  <>
                    <TouchableOpacity
                      onPress={() => (profile as any).following
                        ? Alert.alert('Unfollow?', `Unfollow ${profile.display_name}?`, [
                            { text: 'Cancel', style: 'cancel' },
                            { text: 'Unfollow', style: 'destructive', onPress: () => unfollowBsky.mutate() },
                          ])
                        : followBsky.mutate()}
                      disabled={followBsky.isPending || unfollowBsky.isPending}
                      style={[s.actionBtn, (profile as any).following
                        ? { borderColor: c.border }
                        : { borderColor: c.primary, backgroundColor: c.primary }]}
                    >
                      <Ionicons
                        name={(profile as any).following ? 'checkmark' : 'person-add-outline'}
                        size={15}
                        color={(profile as any).following ? c.textMd : c.onPrimary}
                      />
                      <Text style={[s.actionBtnText, { color: (profile as any).following ? c.textMd : 'white' }]}>
                        {(profile as any).following ? 'Following' : 'Follow'}
                      </Text>
                    </TouchableOpacity>
                    {(profile as any).following && (
                      <TouchableOpacity
                        onPress={() => toggleBskyNotify.mutate()}
                        disabled={toggleBskyNotify.isPending}
                        style={[s.actionBtn, { borderColor: (profile as any).follow_notify ? c.primary : c.border, backgroundColor: (profile as any).follow_notify ? c.primaryBg : 'transparent' }]}
                      >
                        <Ionicons
                          name={(profile as any).follow_notify ? 'notifications' : 'notifications-outline'}
                          size={15}
                          color={(profile as any).follow_notify ? c.primary : c.textMuted}
                        />
                        <Text style={[s.actionBtnText, { color: (profile as any).follow_notify ? c.primary : c.textMuted }]}>
                          {(profile as any).follow_notify ? 'Notifying' : 'Notify'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </>
                ) : (
                  <>
                    {status === 'accepted' && (
                      <TouchableOpacity onPress={() => startDM.mutate()} style={[s.actionBtn, { borderColor: c.border }]}>
                        <Ionicons name="chatbubble-outline" size={15} color={c.primary} />
                        <Text style={[s.actionBtnText, { color: c.textMd }]}>Message</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      onPress={() => followNotif.mutate()}
                      disabled={followNotif.isPending}
                      style={[s.actionBtn, { borderColor: notifying ? c.primary : c.border, backgroundColor: notifying ? c.primaryBg : 'transparent' }]}
                    >
                      <Ionicons name={notifying ? 'notifications' : 'notifications-outline'} size={15} color={notifying ? c.primary : c.textMuted} />
                      <Text style={[s.actionBtnText, { color: notifying ? c.primary : c.textMuted }]}>{notifying ? 'Notifying' : 'Notify'}</Text>
                    </TouchableOpacity>
                    {!status && (
                      <TouchableOpacity onPress={() => sendReq.mutate()} disabled={sendReq.isPending}
                        style={[s.primaryBtn, { backgroundColor: c.primary }]}>
                        <Text style={[s.primaryBtnText, { color: c.onPrimary }]}>Add friend</Text>
                      </TouchableOpacity>
                    )}
                    {status === 'pending' && (
                      // AMOBILE-174: a sent request had no way back from here
                      // either. Confirms first, since the button sits where
                      // "Pending" used to and a stray tap should not silently
                      // withdraw something the other person may be about to
                      // accept.
                      <TouchableOpacity
                        onPress={() => Alert.alert(
                          'Cancel request?',
                          `Withdraw your friend request to ${profile.display_name || profile.username}?`,
                          [
                            { text: 'Keep waiting', style: 'cancel' },
                            { text: 'Cancel request', style: 'destructive', onPress: () => cancelReq.mutate() },
                          ],
                        )}
                        disabled={cancelReq.isPending}
                        style={[s.actionBtn, { borderColor: c.border }]}
                      >
                        <Ionicons name="close-circle-outline" size={15} color={c.textMuted} />
                        <Text style={[s.actionBtnText, { color: c.textMuted }]}>Pending</Text>
                      </TouchableOpacity>
                    )}
                    {status === 'pending_incoming' && (
                      <TouchableOpacity onPress={() => accept.mutate()}
                        style={[s.primaryBtn, { backgroundColor: c.primary }]}>
                        <Text style={[s.primaryBtnText, { color: c.onPrimary }]}>Accept</Text>
                      </TouchableOpacity>
                    )}
                    {status === 'accepted' && (
                      <TouchableOpacity onPress={() => Alert.alert('Unfriend?', undefined, [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Unfriend', style: 'destructive', onPress: () => unfriend.mutate() },
                      ])} style={[s.actionBtn, { borderColor: c.border }]}>
                        <Ionicons name="checkmark" size={15} color={c.green} />
                        <Text style={[s.actionBtnText, { color: c.textMd }]}>Friends</Text>
                      </TouchableOpacity>
                    )}
                  </>
                )}
                {blocked ? (
                  <TouchableOpacity
                    onPress={() => Alert.alert('Unblock user?', `@${username} will be able to appear in your feed again.`, [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Unblock', onPress: () => unblockUser.mutate() },
                    ])}
                    disabled={unblockUser.isPending}
                    style={[s.actionBtn, { borderColor: c.border }]}
                  >
                    <Ionicons name="remove-circle-outline" size={15} color={c.textMuted} />
                    <Text style={[s.actionBtnText, { color: c.textMuted }]}>Unblock</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    onPress={() => Alert.alert('Block user?', `@${username} will be removed from your feed and won't be able to interact with you.`, [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Block', style: 'destructive', onPress: () => blockUser.mutate() },
                    ])}
                    disabled={blockUser.isPending}
                    style={[s.actionBtn, { borderColor: c.border }]}
                  >
                    <Ionicons name="ban-outline" size={15} color={c.red} />
                    <Text style={[s.actionBtnText, { color: c.red }]}>Block</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 6 }}>
            <Text style={[s.name, { color: c.text }]}>{profile.display_name ? renderName(profile.display_name, profile.emojis) : profile.username}</Text>
            {profile.pronouns ? <Text style={{ fontSize: 15, color: c.textLight }}>({profile.pronouns})</Text> : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Text style={[s.username, { color: c.textMuted }]}>{handle(profile.username, (profile as any).is_remote, (profile as any).remote_instance)}</Text>
            {/* AMOBILE-220: same rule as web, a remote account that isn't on
                Bluesky (the refresh re-fetches an ActivityPub actor). */}
            {me && !isSelf && (profile as any).is_remote && !isBluesky && (
              <TouchableOpacity
                onPress={() => refreshRemote.mutate()}
                disabled={refreshRemote.isPending}
                accessibilityLabel="Refresh this profile from its server"
                hitSlop={8}
              >
                <Ionicons name="refresh" size={15} color={c.textMuted} style={refreshRemote.isPending ? { opacity: 0.4 } : undefined} />
              </TouchableOpacity>
            )}
            {/* AMOBILE-160: full size here, where identity lives, as on web. */}
            <CustomHandle domain={(profile as any).custom_domain} size="md" />
            {/* AGORA-249: fediverse/Bluesky mutual-follow indicator — meaningful
                regardless of whether the viewer follows them back. */}
            {(isFediverse || isBluesky) && (profile as any).follows_back && (
              <View style={[s.followsYouTag, { backgroundColor: c.primaryBg }]}>
                <Ionicons name="person-circle-outline" size={12} color={c.primary} />
                <Text style={[s.followsYouText, { color: c.primary }]}>Follows you</Text>
              </View>
            )}
          </View>
          {profile.bio ? <LinkedText text={profile.bio} style={[s.bio, { color: c.textMd }]} emojis={profile.emojis} /> : null}
          {(profile as any).location ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
              <Ionicons name="location-outline" size={13} color={c.textMuted} />
              <Text style={{ fontSize: 15, color: c.textMuted }}>{(profile as any).location}</Text>
            </View>
          ) : null}
          {(profile as any).website ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
              <Ionicons name="link-outline" size={13} color={c.primary} />
              <Text style={{ fontSize: 15, color: c.primary }}>{(profile as any).website}</Text>
            </View>
          ) : null}
          {/* AGORA-253: a remote account's own post/follower/following
              counts, same layout Bluesky itself shows on a profile — in
              place of "friends", which Agora has no concept of for an
              account it doesn't actually track the social graph of. */}
          {(isFediverse || isBluesky) && (profile as any).remote_follower_count != null ? (
            <View style={{ flexDirection: 'row', gap: 16, marginTop: 10 }}>
              <Text style={{ fontSize: 16, color: c.textMuted }}>
                <Text style={{ fontWeight: 'bold', color: c.text }}>{(profile as any).remote_post_count ?? 0}</Text> posts
              </Text>
              <Text style={{ fontSize: 16, color: c.textMuted }}>
                <Text style={{ fontWeight: 'bold', color: c.text }}>{(profile as any).remote_follower_count ?? 0}</Text> followers
              </Text>
              <Text style={{ fontSize: 16, color: c.textMuted }}>
                <Text style={{ fontWeight: 'bold', color: c.text }}>{(profile as any).remote_following_count ?? 0}</Text> following
              </Text>
            </View>
          ) : (
            // AGORA-422: followers and following total every network (Agora, Fediverse, Bluesky)
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 2 }}>
              <Text style={[s.friends, { color: c.textMuted }]}>
                <Text style={{ fontWeight: 'bold', color: c.text }}>{profile.friend_count || 0}</Text> friends
              </Text>
              {(profile as any).follower_count != null && (
                <Text style={[s.friends, { color: c.textMuted }]}>
                  <Text style={{ fontWeight: 'bold', color: c.text }}>{(profile as any).follower_count}</Text> followers
                </Text>
              )}
              {(profile as any).following_count != null && (
                <Text style={[s.friends, { color: c.textMuted }]}>
                  <Text style={{ fontWeight: 'bold', color: c.text }}>{(profile as any).following_count}</Text> following
                </Text>
              )}
            </View>
          )}
          {showAlbums && (
            <TouchableOpacity
              onPress={() => router.push(`/albums/${username}`)}
              style={[s.albumsRow, { borderTopColor: c.border }]}
            >
              <Ionicons name="images-outline" size={16} color={c.primary} />
              <Text style={[s.albumsText, { color: c.primary }]}>
                Albums{albumCount > 0 ? ` (${albumCount})` : ''}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={c.textLight} style={{ marginLeft: 'auto' }} />
            </TouchableOpacity>
          )}
          {/* AMOBILE-186: Wall requires auth, same gate web uses. */}
          {!!me && (
            <TouchableOpacity
              onPress={() => router.push(`/wall/${username}`)}
              style={[s.albumsRow, { borderTopColor: c.border, borderTopWidth: showAlbums ? 0 : StyleSheet.hairlineWidth }]}
            >
              <Ionicons name="create-outline" size={16} color={c.primary} />
              <Text style={[s.albumsText, { color: c.primary }]}>Wall</Text>
              <Ionicons name="chevron-forward" size={16} color={c.textLight} style={{ marginLeft: 'auto' }} />
            </TouchableOpacity>
          )}
        </View>

        {/* Timeline */}
        {!canSeeTimeline ? (
          <View style={[s.private, { backgroundColor: c.card, marginTop: 8 }]}>
            <Ionicons name="lock-closed" size={32} color={c.textLight} />
            {(profile as any).hide_timeline ? (
              <>
                <Text style={[s.privateTitle, { color: c.textMd }]}>Timeline hidden</Text>
                <Text style={[s.privateText, { color: c.textMuted }]}>
                  {profile.display_name} has hidden their post timeline.
                </Text>
              </>
            ) : (
              <>
                <Text style={[s.privateTitle, { color: c.textMd }]}>This profile is private</Text>
                <Text style={[s.privateText, { color: c.textMuted }]}>
                  Add {profile.display_name} as a friend to see their posts.
                </Text>
              </>
            )}
          </View>
        ) : (
          <View style={{ marginTop: 8 }}>
            {pinnedPosts.map((post: any) => (
              <PostCard key={`pinned-${post.id}`} post={post} queryKey={['user-posts', username]} showPinned />
            ))}
            {posts.map((post: any) => (
              <PostCard key={post.id} post={post} queryKey={['user-posts', username]} />
            ))}
            {posts.length === 0 && pinnedPosts.length === 0 && (
              <Text style={[s.noPosts, { color: c.textLight }]}>No posts yet.</Text>
            )}
            <ProfilePostsFooter loading={loadingMorePosts} failed={morePostsFailed} onRetry={loadMorePosts} />
          </View>
        )}
      </ScrollView>
    </Screen>
  )
}

const s = StyleSheet.create({
  movedBanner: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, margin: 12, padding: 12, borderRadius: 12, borderWidth: 1 },
  blockedWrap:   { alignItems: 'center', paddingHorizontal: 32, paddingTop: 48 },
  blockedText:   { fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 14 },
  cover:         { height: 100 },
  profileCard:   { paddingHorizontal: 16, paddingBottom: 16 },
  avatarRow:     { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', marginTop: -36, marginBottom: 12 },
  avatarBorder:  { borderWidth: 4, borderRadius: 40 },
  actions:       { flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', flexShrink: 1, marginTop: 36 },
  actionBtn:     { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6 },
  actionBtnText: { fontSize: 15, fontWeight: '500' },
  primaryBtn:    { borderRadius: 10, paddingHorizontal: 14, paddingVertical: 7 },
  primaryBtnText:{ color: 'white', fontWeight: '600', fontSize: 15 },
  name:          { fontSize: 22, fontWeight: 'bold' },
  username:      { fontSize: 16, marginTop: 2 },
  followsYouTag: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  followsYouText:{ fontSize: 12, fontWeight: '500' },
  bio:           { fontSize: 16, marginTop: 6, lineHeight: 20 },
  friends:       { fontSize: 16, marginTop: 10 },
  albumsRow:     { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  albumsText:    { fontSize: 16, fontWeight: '500' },
  private:       { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 32, marginHorizontal: 12, borderRadius: 16 },
  privateTitle:  { fontSize: 18, fontWeight: '600', marginTop: 12 },
  privateText:   { fontSize: 16, textAlign: 'center', marginTop: 4 },
  noPosts:       { textAlign: 'center', fontSize: 16, paddingVertical: 48 },
})
