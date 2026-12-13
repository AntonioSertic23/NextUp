// ========================================================
// lib/supabase.js
// ========================================================

import { createClient } from "@supabase/supabase-js";
import { refreshTraktAccessToken } from "./trakt.js";
import {
  filterCountableEpisodes,
} from "./episodeProgress.js";
import { SHOW_IMAGE_KEYS, traktImageColumns } from "./traktImages.js";
import { planEpisodeWrites } from "./episodeWrites.js";

const SUPABASE = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
);

/**
 * Persists Trakt OAuth tokens for a user.
 *
 * @param {string} userId - Supabase user UUID
 * @param {Object} tokenData - Token response from Trakt
 * @param {string} tokenData.access_token
 * @param {string} tokenData.refresh_token
 * @param {number} tokenData.expires_in - Lifetime in seconds
 * @param {number} tokenData.created_at - Unix timestamp when token was created
 * @param {string} [oauthRedirectUri] - Same redirect_uri as used for authorize/code exchange — stored for refresh_token grants
 */
export async function saveTraktTokens(userId, tokenData, oauthRedirectUri) {
  const createdAt =
    Number(tokenData.created_at) || Math.floor(Date.now() / 1000);
  const expiresIn = Number(tokenData.expires_in) || 7 * 24 * 60 * 60;
  const expiresAt = new Date((createdAt + expiresIn) * 1000).toISOString();

  const baseRow = {
    trakt_token: tokenData.access_token,
    trakt_refresh_token: tokenData.refresh_token,
    trakt_token_expires_at: expiresAt,
  };

  const includeRedirect =
    typeof oauthRedirectUri === "string" && oauthRedirectUri.trim();

  const row = includeRedirect
    ? { ...baseRow, trakt_oauth_redirect_uri: oauthRedirectUri.trim() }
    : baseRow;

  let { error } = await SUPABASE.from("users").update(row).eq("id", userId);

  if (
    error &&
    includeRedirect &&
    /trakt_oauth_redirect_uri/i.test(error.message || "")
  ) {
    console.warn(
      "[saveTraktTokens] Column trakt_oauth_redirect_uri missing — run db/migration.sql ALTER. Saving tokens without it.",
    );
    ({ error } = await SUPABASE.from("users").update(baseRow).eq("id", userId));
  }

  if (error) {
    console.error("Failed to save Trakt tokens:", error);
    throw new Error(`Failed to save Trakt tokens: ${error.message}`);
  }
}

/**
 * Returns a valid Trakt access token for a user, refreshing it automatically
 * if it has expired.
 *
 * @param {string} userId - Supabase user UUID
 * @returns {Promise<string>} Valid Trakt access token
 * @throws {Error} If the user has no Trakt connection or refresh fails
 */
export async function getValidTraktToken(userId) {
  let user, error;
  ({ data: user, error } = await SUPABASE.from("users")
    .select(
      "trakt_token, trakt_refresh_token, trakt_token_expires_at, trakt_oauth_redirect_uri",
    )
    .eq("id", userId)
    .single());

  // Backwards-compat: column may not exist yet on older databases
  if (error && /trakt_oauth_redirect_uri/i.test(error.message || "")) {
    console.warn(
      "[getValidTraktToken] Column trakt_oauth_redirect_uri missing — run db/migration.sql ALTER. Falling back without it.",
    );
    ({ data: user, error } = await SUPABASE.from("users")
      .select("trakt_token, trakt_refresh_token, trakt_token_expires_at")
      .eq("id", userId)
      .single());
  }

  if (error) {
    console.error("[getValidTraktToken] DB error:", error);
    throw new Error(`Trakt account lookup failed: ${error.message}`);
  }

  if (!user?.trakt_token) {
    const err = new Error("Trakt account not connected");
    err.code = "TRAKT_RECONNECT_REQUIRED";
    throw err;
  }

  const now = new Date();
  const expiresAt = user.trakt_token_expires_at
    ? new Date(user.trakt_token_expires_at)
    : null;

  // Token still valid (with 5-minute buffer). Invalid dates fall through to refresh.
  const expiresMs = expiresAt?.getTime?.();
  if (
    Number.isFinite(expiresMs) &&
    expiresMs - 5 * 60 * 1000 > now.getTime()
  ) {
    return user.trakt_token;
  }

  // Token expired or no expiry info — try to refresh
  if (!user.trakt_refresh_token) {
    const err = new Error(
      "Trakt token expired and no refresh token available. Please reconnect your Trakt account.",
    );
    err.code = "TRAKT_RECONNECT_REQUIRED";
    throw err;
  }

  console.log(`Trakt token expired for user ${userId}, refreshing...`);

  try {
    const tokenData = await refreshTraktAccessToken(
      user.trakt_refresh_token,
      user.trakt_oauth_redirect_uri,
    );
    await saveTraktTokens(userId, tokenData);
    return tokenData.access_token;
  } catch (refreshErr) {
    const err = new Error(
      refreshErr.message ||
        "Trakt token refresh failed. Please reconnect your Trakt account.",
    );
    err.code = "TRAKT_RECONNECT_REQUIRED";
    err.cause = refreshErr;
    throw err;
  }
}

/**
 * Resolves the authenticated Supabase user ID from an Authorization header.
 *
 * Expects a Bearer token containing a valid Supabase access token (JWT).
 *
 * @async
 * @param {string} authorization - Authorization header value ("Bearer <token>")
 * @returns {Promise<string>} Supabase user ID
 * @throws {Error} If the token is missing or invalid
 */
export async function resolveUserIdFromToken(authorization) {
  const accessToken = authorization?.replace("Bearer ", "");

  if (!accessToken) throw new Error("Missing access token");

  const { data, error } = await SUPABASE.auth.getUser(accessToken);

  if (error || !data?.user) {
    throw new Error("Invalid or expired token");
  }

  return data.user.id;
}

/**
 * Saves or updates a show in the database.
 * @param {Object} show - Show object from Trakt API
 * @param {string|null} lastWatchedAt - Last watched timestamp
 * @returns {Promise<string|null>} Returns slug_id of the show in the DB, or null if failed
 * @throws Will throw an error if upsert fails critically
 */
export async function saveShow(show, lastWatchedAt) {
  try {
    const {
      data: { id: showId, slug_id: traktIdentifier },
      error,
    } = await SUPABASE.from("shows")
      .upsert(
        {
          trakt_id: show.ids?.trakt,
          slug_id: show.ids?.slug ?? null,
          tvdb_id: show.ids?.tvdb ?? null,
          imdb_id: show.ids?.imdb ?? null,
          tmdb_id: show.ids?.tmdb ?? null,
          last_watched_at: lastWatchedAt ?? null,
          title: show.title ?? null,
          year: show.year ?? null,
          tagline: show.tagline ?? null,
          overview: show.overview ?? null,
          first_aired: show.first_aired ?? null,
          airs_day: show.airs?.day ?? null,
          airs_time: show.airs?.time ?? null,
          airs_timezone: show.airs?.timezone ?? null,
          runtime: show.runtime ?? null,
          country: show.country ?? null,
          status: show.status ?? null,
          rating: show.rating ?? null,
          votes: show.votes ?? null,
          trailer: show.trailer ?? null,
          homepage: show.homepage ?? null,
          network: show.network ?? null,
          updated_at: show.updated_at ?? null,
          language: show.language ?? null,
          genres: show.genres?.join(",") ?? null,
          subgenres: show.subgenres?.join(",") ?? null,
          aired_episodes: show.aired_episodes ?? null,
          ...traktImageColumns(show.images, SHOW_IMAGE_KEYS),
        },
        { onConflict: "trakt_id" },
      )
      .select("id, slug_id")
      .single();

    if (error) {
      console.error("Failed to save show:", show.title, error);
      throw new Error(`Failed to save show '${show.title}': ${error.message}`);
    }

    if (!showId || !traktIdentifier) {
      console.warn("Upsert returned no data for show:", show.title);
      return null;
    }

    return { showId, traktIdentifier };
  } catch (err) {
    console.error("Unexpected error in saveShow:", show.title, err);
    throw err;
  }
}

/**
 * Saves user watch progress for a show in batch.
 *
 * Instead of querying each episode individually (N+1), fetches all episode
 * IDs for the show in one query, maps the Trakt watch data, and batch-upserts.
 *
 * @param {Array} traktSeasons - Seasons array from Trakt watched response
 * @param {string} showId - Supabase show UUID
 * @param {string} userId - Supabase user UUID
 */
export async function saveTraktUserEpisodes(traktSeasons, showId, userId) {
  const { data: dbEpisodes, error } = await SUPABASE.from("episodes")
    .select("id, season_number, episode_number")
    .eq("show_id", showId);

  if (error || !dbEpisodes?.length) return;

  const episodeMap = new Map(
    dbEpisodes.map((ep) => [`${ep.season_number}-${ep.episode_number}`, ep.id]),
  );

  const rows = [];
  for (const season of traktSeasons) {
    for (const episode of season.episodes) {
      const episodeId = episodeMap.get(`${season.number}-${episode.number}`);
      if (!episodeId) continue;

      rows.push({
        user_id: userId,
        episode_id: episodeId,
        watched_at: episode.last_watched_at ?? null,
      });
    }
  }

  if (!rows.length) return;

  const { error: upsertError } = await SUPABASE.from("user_episodes").upsert(
    rows,
    { onConflict: "user_id,episode_id" },
  );

  if (upsertError) {
    console.error("Batch upsert user_episodes failed:", upsertError.message);
  }
}

/**
 * Saves all seasons and episodes for a show using batch upserts.
 *
 * 1. Batch-upsert all seasons → get back their DB IDs
 * 2. Map season trakt_id → DB id
 * 3. Batch-upsert all episodes with correct season_id foreign keys
 *
 * Season 0 (Trakt "Specials") is stored too. Specials never count toward
 * progress / Next Up (see episodeProgress.js); they only count in
 * statistics when the user opts in per episode (user_episodes.count_in_stats).
 *
 * @param {Array} seasons - Season objects from Trakt API (fetched with specials=true)
 * @param {string} showId - Supabase show UUID
 */
export async function saveShowSeasonsAndEpisodes(seasons, showId) {
  if (!seasons?.length) return;

  const seasonRows = seasons
    .filter((s) => s.ids?.trakt && Number.isFinite(s.number) && s.number >= 0)
    .map((season) => ({
      tmdb_id: season.ids?.tmdb ?? null,
      tvdb_id: season.ids?.tvdb ?? null,
      trakt_id: season.ids.trakt,
      show_id: showId,
      season_number: season.number,
      title: season.title ?? null,
      episode_count: season.episode_count ?? null,
      aired_episodes: season.aired_episodes ?? null,
      votes: season.votes ?? null,
      rating: season.rating ?? null,
      ...traktImageColumns(season.images, [
        ["thumb", "image_thumb"],
        ["poster", "image_poster"],
      ]),
      overview: season.overview ?? null,
      updated_at: season.updated_at ?? null,
      first_aired: season.first_aired ?? null,
    }));

  if (!seasonRows.length) {
    await markSpecialsSynced(showId);
    return;
  }

  const { data: savedSeasons, error: seasonError } = await SUPABASE.from(
    "seasons",
  )
    .upsert(seasonRows, { onConflict: "trakt_id" })
    .select("id, trakt_id");

  if (seasonError) {
    throw new Error(`Seasons upsert failed: ${seasonError.message}`);
  }

  const seasonIdMap = new Map(
    (savedSeasons || []).map((s) => [s.trakt_id, s.id]),
  );

  const episodeRows = [];
  for (const season of seasons) {
    if (!Number.isFinite(season.number) || season.number < 0) continue;
    const seasonId = seasonIdMap.get(season.ids?.trakt);
    if (!seasonId || !season.episodes?.length) continue;

    for (const episode of season.episodes) {
      if (!episode.ids?.trakt) continue;

      episodeRows.push({
        show_id: showId,
        season_id: seasonId,
        trakt_id: episode.ids.trakt,
        imdb_id: episode.ids?.imdb ?? null,
        tmdb_id: episode.ids?.tmdb ?? null,
        tvdb_id: episode.ids?.tvdb ?? null,
        title: episode.title ?? null,
        votes: episode.votes ?? null,
        ...traktImageColumns(episode.images, [
          ["screenshot", "image_screenshot"],
        ]),
        episode_number: episode.number,
        rating: episode.rating ?? null,
        season_number: episode.season ?? season.number,
        runtime: episode.runtime ?? null,
        overview: episode.overview ?? null,
        updated_at: episode.updated_at ?? null,
        first_aired: episode.first_aired ?? null,
        episode_type: episode.episode_type ?? null,
      });
    }
  }

  if (!episodeRows.length) {
    await markSpecialsSynced(showId);
    return;
  }

  const { data: existing, error: existingError } = await SUPABASE.from(
    "episodes",
  )
    .select("id, trakt_id, season_number, episode_number")
    .eq("show_id", showId);

  if (existingError) {
    throw new Error(`Episodes lookup failed: ${formatDbError(existingError)}`);
  }

  const { upserts, retargets } = planEpisodeWrites(episodeRows, existing ?? []);

  // Move episodes that already occupy the season/episode slot before
  // inserting rows that may reuse a trakt id those rows are giving up.
  await upsertEpisodeChunks(retargets, "id");
  await upsertEpisodeChunks(upserts, "trakt_id");
  await markSpecialsSynced(showId);
}

/**
 * Records that the show's seasons were saved with specials included, so
 * getShowDetails does not backfill season 0 again.
 *
 * @param {string} showId - Supabase show UUID
 */
export async function markSpecialsSynced(showId) {
  const { error } = await SUPABASE.from("shows")
    .update({ specials_synced: true })
    .eq("id", showId);
  if (error) {
    console.error("markSpecialsSynced failed:", showId, error.message);
  }
}

const EPISODE_UPSERT_CHUNK = 100;

function formatDbError(error) {
  return [error?.message, error?.details, error?.hint].filter(Boolean).join(" — ");
}

async function upsertEpisodeChunks(rows, onConflict) {
  for (let i = 0; i < rows.length; i += EPISODE_UPSERT_CHUNK) {
    const chunk = rows.slice(i, i + EPISODE_UPSERT_CHUNK);
    const { error } = await SUPABASE.from("episodes").upsert(chunk, {
      onConflict,
    });
    if (error) {
      throw new Error(`Episodes upsert failed: ${formatDbError(error)}`);
    }
  }
}

/**
 * Fetches a show with nested seasons/episodes and user-specific state.
 * Looks up by slug_id, or by trakt_id when the identifier is numeric
 * (so Discover links with Trakt IDs still hit the DB cache).
 *
 * @param {string} userId - Authenticated user UUID
 * @param {string} traktIdentifier - Trakt slug or numeric id
 * @returns {Promise<Object|null>}
 */
export async function getShowWithSeasonsAndEpisodes(userId, traktIdentifier) {
  try {
    const id = String(traktIdentifier ?? "").trim();
    if (!id) return null;

    const SHOW_SELECT = `
      id,
      trakt_id,
      slug_id,
      title,
      year,
      status,
      tagline,
      overview,
      rating,
      genres,
      runtime,
      network,
      image_poster,
      image_fanart,
      specials_synced
    `;

    const SEASON_SELECT = "id, show_id, season_number, title, episode_count";
    const EPISODE_SELECT = `
      id,
      season_id,
      show_id,
      title,
      season_number,
      episode_number,
      first_aired,
      overview,
      image_screenshot,
      episode_type
    `;

    // Prefer slug; also match trakt_id when the caller passes a numeric id.
    let showQuery = SUPABASE.from("shows").select(SHOW_SELECT);
    if (/^\d+$/.test(id)) {
      showQuery = showQuery.or(`slug_id.eq.${id},trakt_id.eq.${id}`);
    } else {
      showQuery = showQuery.eq("slug_id", id);
    }

    const { data: show, error: showError } = await showQuery.maybeSingle();

    if (showError || !show) {
      console.error("Show not found:", showError?.message);
      return null;
    }

    const [
      seasonsResult,
      episodesResult,
      watchedResult,
      listId,
      ratingResult,
      noteResult,
    ] = await Promise.all([
      SUPABASE.from("seasons")
        .select(SEASON_SELECT)
        .eq("show_id", show.id)
        .order("season_number", { ascending: true }),
      SUPABASE.from("episodes")
        .select(EPISODE_SELECT)
        .eq("show_id", show.id)
        .order("season_number", { ascending: true })
        .order("episode_number", { ascending: true }),
      SUPABASE.from("user_episodes")
        .select("episode_id, watched_at, count_in_stats, episodes!inner(id)")
        .eq("user_id", userId)
        .eq("episodes.show_id", show.id),
      getDefaultListId(userId),
      SUPABASE.from("user_show_ratings")
        .select("score")
        .eq("user_id", userId)
        .eq("show_id", show.id)
        .maybeSingle(),
      SUPABASE.from("show_notes")
        .select("content")
        .eq("user_id", userId)
        .eq("show_id", show.id)
        .maybeSingle(),
    ]);

    if (seasonsResult.error) {
      console.error("Error fetching seasons:", seasonsResult.error.message);
      return { ...show, seasons: [], in_collection: false, user_rating: null };
    }

    const seasons = seasonsResult.data ?? [];
    const episodes = episodesResult.error ? [] : (episodesResult.data ?? []);
    if (episodesResult.error) {
      console.error("Error fetching episodes:", episodesResult.error.message);
    }

    const watchedData = watchedResult.error ? [] : (watchedResult.data ?? []);
    if (watchedResult.error) {
      console.error("Error fetching watched episodes:", watchedResult.error);
    }

    const watchedMap = new Map(
      watchedData.map((row) => [row.episode_id, row]),
    );

    const seasonsWithEpisodes = seasons.map((season) => ({
      ...season,
      episodes: episodes
        .filter((ep) => ep.season_id === season.id)
        .map((episode) => {
          const watched = watchedMap.get(episode.id);
          return {
            ...episode,
            watched_at: watched?.watched_at ?? null,
            count_in_stats: !!watched?.count_in_stats,
          };
        }),
    }));

    let in_collection = false;
    if (listId) {
      const { count, error: lsError } = await SUPABASE.from("list_shows")
        .select("id", { count: "exact", head: true })
        .eq("show_id", show.id)
        .eq("list_id", listId);

      if (lsError) {
        console.error(
          "Error checking if show is in collection:",
          lsError.message,
        );
      } else {
        in_collection = (count ?? 0) > 0;
      }
    }

    let user_rating = null;
    if (ratingResult.error) {
      console.error("Error fetching user rating:", ratingResult.error.message);
    } else if (ratingResult.data?.score != null) {
      user_rating = ratingResult.data.score;
    }

    const note = noteResult.error ? null : (noteResult.data ?? null);
    if (noteResult.error) {
      console.error("Error fetching show note:", noteResult.error.message);
    }

    return {
      ...show,
      seasons: seasonsWithEpisodes,
      in_collection,
      user_rating,
      note,
    };
  } catch (err) {
    console.error("Unexpected error:", err);
    return null;
  }
}

export async function saveUserEpisodes(userId, episodeIds) {
  try {
    const watchedAt = new Date().toISOString();
    // Explicit watched_at so re-marks / upserts bump last_watched_at
    const rows = episodeIds.map((episodeId) => ({
      user_id: userId,
      episode_id: episodeId,
      watched_at: watchedAt,
    }));

    //  Bulk upsert
    const { error: upsertError } = await SUPABASE.from("user_episodes").upsert(
      rows,
      { onConflict: "user_id,episode_id" },
    );

    if (upsertError) {
      throw upsertError;
    }

    // Fetch trakt_ids for all episodes
    const { data, error: fetchError } = await SUPABASE.from("episodes")
      .select("trakt_id")
      .in("id", episodeIds);

    if (fetchError) {
      throw fetchError;
    }

    return data.map((row) => row.trakt_id);
  } catch (err) {
    console.error("saveUserEpisodes failed:", episodeIds, err);
    throw err;
  }
}

/**
 * Deletes one or more watched episodes for a user and returns their Trakt IDs.
 *
 * @param {string} userId - User UUID.
 * @param {string[]} episodeIds - List of episode UUIDs to delete.
 * @returns {Promise<number[]>} Array of Trakt episode IDs of deleted episodes.
 * @throws {Error} If delete or lookup fails.
 */
export async function deleteUserEpisodes(userId, episodeIds) {
  try {
    if (!Array.isArray(episodeIds) || episodeIds.length === 0) {
      return [];
    }

    // 1. Fetch trakt_ids first
    const { data, error: fetchError } = await SUPABASE.from("episodes")
      .select("id, trakt_id")
      .in("id", episodeIds);

    if (fetchError) throw fetchError;

    const traktIds = data.map((row) => row.trakt_id);

    // 2. Bulk delete watched episodes
    const { error: deleteError } = await SUPABASE.from("user_episodes")
      .delete()
      .eq("user_id", userId)
      .in("episode_id", episodeIds);

    if (deleteError) throw deleteError;

    return traktIds;
  } catch (err) {
    console.error("deleteUserEpisodes failed:", episodeIds, err);
    throw err;
  }
}

/**
 * Fetches the next unwatched episode for a given show and list of watched episode IDs.
 *
 * @async
 * @param {number|string} showId - Supabase show ID
 * @param {Array<number|string>} watchedIds - Array of watched episode IDs
 * @returns {Promise<number|null>} ID of the next unwatched episode, or null if all watched
 * @throws {Error} If the query fails
 */
export async function getNextUnwatchedEpisode(showId, watchedIds) {
  try {
    const { data: episodes, error } = await SUPABASE.from("episodes")
      .select("id, season_number, title, episode_type")
      .eq("show_id", showId)
      .gt("season_number", 0)
      .order("season_number", { ascending: true })
      .order("episode_number", { ascending: true });

    if (error) throw error;

    const watchedSet = new Set(watchedIds ?? []);
    const next = filterCountableEpisodes(episodes).find(
      (ep) => !watchedSet.has(ep.id),
    );

    return next?.id ?? null;
  } catch (err) {
    console.error("getNextUnwatchedEpisode failed:", err);
    throw err;
  }
}

async function getCountableEpisodesForShow(showId) {
  const { data: episodes, error } = await SUPABASE.from("episodes")
    .select("id, season_number, title, episode_type")
    .eq("show_id", showId)
    .gt("season_number", 0)
    .order("season_number", { ascending: true })
    .order("episode_number", { ascending: true });

  if (error) throw error;
  return filterCountableEpisodes(episodes ?? []);
}

function maxWatchedAt(watchedRows) {
  if (!watchedRows?.length) return null;
  let max = null;
  for (const row of watchedRows) {
    if (!row.watched_at) continue;
    const t = new Date(row.watched_at).getTime();
    if (!max || t > max) max = t;
  }
  return max != null ? new Date(max).toISOString() : null;
}

/**
 * Recomputes list_shows progress for one user + show (all lists that contain it).
 * Uses actual user_episodes counts — not increment/decrement deltas.
 */
export async function refreshListShowsForUserShow(userId, showId) {
  const [{ data: userLists, error: listErr }, countable] = await Promise.all([
    SUPABASE.from("lists").select("id").eq("user_id", userId),
    getCountableEpisodesForShow(showId),
  ]);

  if (listErr) throw listErr;
  const countableIds = countable.map((ep) => ep.id);
  const totalEpisodes = countableIds.length;
  const listIds = (userLists ?? []).map((l) => l.id);
  if (!listIds.length) return null;

  const listShowsPromise = SUPABASE.from("list_shows")
    .select("id, list_id, is_completed, completed_at")
    .eq("show_id", showId)
    .in("list_id", listIds);

  const watchedPromise = countableIds.length
    ? SUPABASE.from("user_episodes")
        .select("episode_id, watched_at")
        .eq("user_id", userId)
        .in("episode_id", countableIds)
    : Promise.resolve({ data: [], error: null });

  const [{ data: listShows, error: lsErr }, { data: watchedData, error: watchedErr }] =
    await Promise.all([listShowsPromise, watchedPromise]);

  if (lsErr) throw lsErr;
  if (watchedErr) throw watchedErr;
  if (!listShows?.length) return null;

  const watchedRows = watchedData ?? [];
  const watchedIds = watchedRows.map((r) => r.episode_id);
  const watchedCount = watchedIds.length;
  const lastWatchedAt = maxWatchedAt(watchedRows);

  let nextEpisodeId = null;
  if (totalEpisodes > 0 && watchedCount < totalEpisodes) {
    const watchedSet = new Set(watchedIds);
    nextEpisodeId = countable.find((ep) => !watchedSet.has(ep.id))?.id ?? null;
  }

  const isCompleted = totalEpisodes > 0 && watchedCount >= totalEpisodes;

  const updatePayload = {
    total_episodes: totalEpisodes,
    watched_episodes: watchedCount,
    next_episode_id: nextEpisodeId,
    is_completed: isCompleted,
    last_watched_at: lastWatchedAt,
  };

  await Promise.all(
    listShows.map(async (listShow) => {
      const { error: updateError } = await SUPABASE.from("list_shows")
        .update({
          ...updatePayload,
          completed_at: isCompleted
            ? listShow.completed_at || new Date().toISOString()
            : null,
        })
        .eq("id", listShow.id);

      if (updateError) throw updateError;
    }),
  );

  // Return one refreshed row (with next episode) for the client — avoids a
  // second lists lookup was removed with getListShowProgressForUser.
  const { data: listShow, error: progressErr } = await SUPABASE.from("list_shows")
    .select(
      `
      is_completed,
      watched_episodes,
      total_episodes,
      last_watched_at,
      next_episode:episodes!next_episode_id (
        id,
        episode_number,
        season_number,
        title,
        image_screenshot,
        overview,
        first_aired
      ),
      shows (
        id,
        slug_id,
        title,
        year,
        rating,
        image_poster
      )
      `,
    )
    .eq("id", listShows[0].id)
    .maybeSingle();

  if (progressErr) {
    console.warn("refreshListShowsForUserShow: progress fetch failed:", progressErr);
    return updatePayload;
  }

  return listShow ?? updatePayload;
}

/**
 * Get the default list ID for a given user.
 *
 * @param {string} userId - User ID
 * @returns {Promise<string|null>} The default list ID, or null if not found / error
 */
export async function getDefaultListId(userId) {
  try {
    const {
      data: { id: listId },
      error,
    } = await SUPABASE.from("lists")
      .select("id")
      .eq("user_id", userId)
      .eq("is_default", true)
      .single();

    if (error) {
      console.error("Error fetching default list:", error.message);
      return null;
    }

    return listId ?? null;
  } catch (err) {
    console.error("Unexpected error fetching default list:", err);
    return null;
  }
}

/**
 * Add a show to a user's list.
 *
 * @async
 * @param {number} showId - Supabase show ID
 * @param {number} listId - Supabase list ID
 * @param {string} userId - Supabase user ID
 * @returns {Promise<void>}
 */
export async function addShowToList(showId, listId, userId) {
  try {
    const listShow = await getListShowInformation(showId, listId, userId);

    const { error } = await SUPABASE.from("list_shows").upsert(listShow, {
      onConflict: "list_id,show_id",
    });

    if (error) throw error;
  } catch (err) {
    console.error("addShowToList failed:", err);
    throw err;
  }
}

/**
 * Remove a show from a list.
 *
 * @async
 * @param {number} listId - Supabase list ID
 * @param {number} showId - Supabase show ID
 * @returns {Promise<void>}
 */
export async function removeShowFromList(listId, showId) {
  try {
    const { error } = await SUPABASE.from("list_shows")
      .delete()
      .eq("list_id", listId)
      .eq("show_id", showId);

    if (error) throw error;
  } catch (err) {
    console.error("deleteUserEpisode failed:", err);
    throw err;
  }
}

/**
 * Fetches all shows currently stored in the database.
 * Used by the scheduled sync function to check for new episodes.
 *
 * @returns {Promise<Array>} Array of show objects with id, trakt_id, title, aired_episodes, status
 * @throws {Error} If the database query fails
 */
export async function getAllTrackedShows() {
  const { data, error } = await SUPABASE.from("shows")
    .select(
      `id, trakt_id, slug_id, title, aired_episodes, status, ${SHOW_IMAGE_KEYS.map(([, column]) => column).join(", ")}`,
    )
    .order("title");

  if (error) {
    console.error("Failed to fetch shows:", error);
    throw new Error(`Failed to fetch shows: ${error.message}`);
  }

  return data || [];
}

/**
 * Syncs a show's genres into the genres and show_genres tables.
 *
 * For each genre string: upserts into `genres` (by slug), then
 * links to the show via `show_genres`. Existing links not in the
 * new list are removed.
 *
 * @param {string} showId - Supabase show UUID
 * @param {string[]} genreNames - Array of genre name strings (e.g. ["drama", "thriller"])
 */
export async function saveShowGenres(showId, genreNames) {
  if (!showId || !genreNames?.length) return;

  try {
    const rows = genreNames.map((name) => ({
      name: name.trim().toLowerCase(),
      slug: name.trim().toLowerCase().replace(/\s+/g, "-"),
    }));

    const { data: genres, error: genreError } = await SUPABASE.from("genres")
      .upsert(rows, { onConflict: "slug" })
      .select("id, slug");

    if (genreError) {
      console.error("Genre upsert failed:", genreError.message);
      return;
    }

    const links = genres.map((g) => ({ show_id: showId, genre_id: g.id }));

    await SUPABASE.from("show_genres").delete().eq("show_id", showId);

    if (links.length) {
      const { error: linkError } = await SUPABASE.from("show_genres").insert(
        links,
      );
      if (linkError) {
        console.error("show_genres insert failed:", linkError.message);
      }
    }
  } catch (err) {
    console.error("saveShowGenres failed:", err);
  }
}

/**
 * Updates a show's metadata fields (e.g. aired_episodes, status).
 *
 * @param {string} showId - Supabase show UUID
 * @param {Object} metadata - Fields to update
 * @throws {Error} If the update fails
 */
export async function updateShowMetadata(showId, metadata) {
  const { error } = await SUPABASE.from("shows")
    .update({ ...metadata, updated_at: new Date().toISOString() })
    .eq("id", showId);

  if (error) {
    console.error("Failed to update show metadata:", error);
    throw new Error(`Failed to update show: ${error.message}`);
  }
}

/**
 * Refreshes all list_shows entries for a given show after new episodes are added.
 *
 * For each user tracking this show:
 * - Recalculates total_episodes and watched_episodes
 * - Finds the next unwatched episode
 * - Unmarks is_completed if new unwatched episodes exist
 *
 * @param {string} showId - Supabase show UUID
 */
export async function refreshListShowsForShow(showId) {
  const { data: listShows, error: lsError } = await SUPABASE.from("list_shows")
    .select("list_id, lists!inner(user_id)")
    .eq("show_id", showId);

  if (lsError || !listShows?.length) return;

  const userIds = [
    ...new Set(
      listShows.map((row) => row.lists?.user_id).filter(Boolean),
    ),
  ];

  for (const userId of userIds) {
    try {
      await refreshListShowsForUserShow(userId, showId);
    } catch (err) {
      console.error(
        `Error refreshing list_shows for user ${userId} show ${showId}:`,
        err,
      );
    }
  }
}

/**
 * Retrieves all necessary information to insert a show into a user's list.
 *
 * @async
 * @param {number|string} showId - The Supabase ID of the show
 * @param {number|string} listId - The ID of the user's list
 * @param {string} userId - Supabase user ID
 * @returns {Promise<Object>} Object containing list-show information
 */
async function getListShowInformation(showId, listId, userId) {
  const countable = await getCountableEpisodesForShow(showId);
  const countableIds = countable.map((ep) => ep.id);
  const totalEpisodes = countableIds.length;

  let watchedData = [];
  if (countableIds.length) {
    const { data, error: watchedError } = await SUPABASE.from("user_episodes")
      .select("episode_id, watched_at")
      .eq("user_id", userId)
      .in("episode_id", countableIds);

    if (watchedError) throw watchedError;
    watchedData = data ?? [];
  }

  const watchedCount = watchedData.length;
  const isCompleted = totalEpisodes > 0 && watchedCount >= totalEpisodes;
  const lastWatchedAt = maxWatchedAt(watchedData);

  let completedAt = null;
  if (isCompleted && lastWatchedAt) {
    completedAt = lastWatchedAt;
  }

  let nextEpisodeId = null;
  if (!isCompleted && totalEpisodes > 0) {
    const watchedSet = new Set(watchedData.map((ep) => ep.episode_id));
    nextEpisodeId = countable.find((ep) => !watchedSet.has(ep.id))?.id ?? null;
  }

  return {
    list_id: listId,
    show_id: showId,
    is_completed: isCompleted,
    completed_at: completedAt,
    watched_episodes: watchedCount,
    total_episodes: totalEpisodes,
    next_episode_id: nextEpisodeId,
    last_watched_at: lastWatchedAt,
  };
}
