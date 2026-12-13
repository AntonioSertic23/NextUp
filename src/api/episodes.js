import { getSession, getUser } from "../stores/userStore.js";
import { getSupabaseClient } from "../services/supabase.js";
import { invalidateWatchlistAndStats } from "../services/pageCache.js";

/**
 * Marks or unmarks episodes as watched via a Netlify function
 * and synchronizes the change with Trakt.
 *
 * @param {string} showId - Internal show UUID.
 * @param {Array} episodeIds - List of internal episode UUIDs.
 * @param {boolean} markAsWatched - true to mark, false to unmark.
 * @returns {Promise<{success: boolean, listShow?: Object|null}>} Result payload.
 */
export async function markEpisodes(showId, episodeIds, markAsWatched) {
  const { access_token } = getSession();

  const res = await fetch("/.netlify/functions/markEpisodes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${access_token}`,
    },
    body: JSON.stringify({
      action: markAsWatched ? "mark" : "unmark",
      showId,
      episodeIds,
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`markEpisodes failed: ${res.status} ${text}`);
  }

  invalidateWatchlistAndStats();

  try {
    return await res.json();
  } catch {
    return { success: true, listShow: null };
  }
}

/**
 * Sets whether a watched special (season 0 episode) counts in statistics.
 * Specials never affect progress or Next Up; this only changes stats.
 * The flag lives on the user's `user_episodes` row, so it resets when the
 * episode is unmarked.
 *
 * @param {string} episodeId - Internal episode UUID.
 * @param {boolean} countInStats - true to include the special in statistics.
 * @returns {Promise<void>}
 */
export async function setSpecialCountInStats(episodeId, countInStats) {
  const SUPABASE = await getSupabaseClient();
  const { id: userId } = getUser();

  const { data, error } = await SUPABASE.from("user_episodes")
    .update({ count_in_stats: !!countInStats })
    .eq("user_id", userId)
    .eq("episode_id", episodeId)
    .select("episode_id");

  if (error) throw error;
  if (!data?.length) {
    throw new Error("Episode is not marked as watched.");
  }

  invalidateWatchlistAndStats();
}
