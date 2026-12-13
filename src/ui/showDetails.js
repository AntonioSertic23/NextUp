import { manageCollection, getRelatedShows } from "../api/shows.js";
import { getDefaultListId } from "../api/watchlist.js";
import { getShowNote, saveShowNote, deleteShowNote } from "../api/notes.js";
import { invalidateWatchlistAndStats } from "../services/pageCache.js";
import { markEpisodes, setSpecialCountInStats } from "../api/episodes.js";
import { getEpisodesForBinge } from "../api/tonight.js";
import { resolveBingeEpisodeIds } from "../utils/tonightAndBinge.js";
import { hasEpisodeAired } from "../utils/aired.js";
import {
  attachEpisodeInfoHandler,
  updateMarkButton,
  updateSeasonProgress,
  setSpecialChipState,
  EPISODE_MARK_BTN,
} from "./episodeModal.js";
import {
  MARK_ICON,
  UNMARK_ICON,
  BOOKMARK_OUTLINE_ICON,
  BOOKMARK_FILLED_ICON,
} from "../utils/icons.js";
import { renderPopcornRatingHtml, bindPopcornRating } from "./showRating.js";
import { escapeHtml, posterImg } from "../utils/html.js";
import { showToast, toastError } from "./toast.js";

function computeSeasonProgress(episodes) {
  const total = episodes.length;
  if (total === 0) return { progressBarPercent: 0, progressText: "0/0" };

  const completed = episodes.filter((ep) => Boolean(ep.watched_at)).length;

  return {
    progressBarPercent: Math.round((completed / total) * 100),
    progressText: `${completed}/${total}`,
    seasonCompleted: completed >= total,
  };
}

function computeEpisodeProgress(episode) {
  const epWatched = !!episode.watched_at;
  const aired = hasEpisodeAired(episode);
  const btnClass = epWatched ? "unmark-watched" : "mark-watched";
  const btnIcon = epWatched ? UNMARK_ICON : MARK_ICON;
  const btnAria = epWatched ? "Unmark as watched" : "Mark as watched";
  const btnDisabled = !epWatched && !aired;

  let airedStr = "Unknown";
  if (episode.first_aired) {
    const firstAiredDate = new Date(episode.first_aired);
    if (!isNaN(firstAiredDate.getTime())) {
      airedStr = new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }).format(firstAiredDate);
    }
  }

  const episodeInfo = `S${String(episode.season_number).padStart(
    2,
    "0"
  )}E${String(episode.episode_number).padStart(2, "0")} - ${airedStr}`;

  return { episodeInfo, btnClass, btnIcon, btnAria, btnDisabled };
}

/** Trakt puts specials / bonus episodes in season 0. */
function isSpecialsSeason(season) {
  return Number(season?.season_number) === 0;
}

/**
 * Toggle for a special: whether it counts in statistics. CSS shows it
 * only while the episode is marked as watched.
 */
function renderSpecialChip(ep) {
  const on = !!(ep.watched_at && ep.count_in_stats);
  return `
            <button
              type="button"
              class="special-count-chip${on ? " is-on" : ""}"
              aria-pressed="${on ? "true" : "false"}"
              title="${on ? "Counted in statistics — click to exclude" : "Not counted in statistics — click to include"}"
            >Count in stats</button>`;
}

function renderSeasonEpisodes(episodes, { specials = false } = {}) {
  return `
      ${episodes
        .map((ep) => {
          const { episodeInfo, btnClass, btnIcon, btnAria, btnDisabled } =
            computeEpisodeProgress(ep);

          return `
          <div class="episode" data-episode-id="${escapeHtml(ep.id)}">
            <div class="episode_info-container">
              <p class="episode_title">${escapeHtml(ep.title || "Untitled")}</p>
              <p class="episode_info">${escapeHtml(episodeInfo)}</p>
            </div>
            ${specials ? renderSpecialChip(ep) : ""}

            <button
              type="button"
              class="${btnClass}"
              aria-label="${btnAria}"
              title="${btnDisabled ? "Not yet aired" : btnAria}"
              ${btnDisabled ? "disabled" : ""}
            >${btnIcon}</button>
          </div>`;
        })
        .join("")}
    `;
}

function renderSeason(season) {
  const seasonDiv = document.createElement("div");
  seasonDiv.classList.add("season");
  seasonDiv.dataset.seasonId = season.season_number;
  const specials = isSpecialsSeason(season);
  if (specials) seasonDiv.classList.add("season--specials");
  const seasonLabel = specials ? "Specials" : `Season ${season.season_number}`;

  const { progressBarPercent, progressText, seasonCompleted } =
    computeSeasonProgress(season.episodes);

  const episodes = Array.isArray(season.episodes) ? season.episodes : [];
  const hasAiredUnwatched = episodes.some(
    (ep) => !ep.watched_at && hasEpisodeAired(ep),
  );
  const seasonBtnDisabled = !seasonCompleted && !hasAiredUnwatched;

  const seasonAria = seasonCompleted
    ? "Unmark whole season"
    : "Mark whole season as watched";

  seasonDiv.innerHTML = `
      <div class="season-container">
        <button
          type="button"
          class="${seasonCompleted ? "unmark-watched" : "mark-watched"} season_mark_btn"
          aria-label="${seasonAria}"
          title="${seasonBtnDisabled ? "Season not yet aired" : seasonAria}"
          ${seasonBtnDisabled ? "disabled" : ""}
        >${seasonCompleted ? UNMARK_ICON : MARK_ICON}</button>
        <p class="season_number"${specials ? ` title="Bonus episodes — they don't affect progress or Next Up, and count in statistics only when you choose"` : ""}>${seasonLabel}</p>
        <div class="progress-container">
          <div class="progress-bar">
            <div class="progress-bar-fill" style="width: ${progressBarPercent}%;"></div>
          </div>
          <p class="progress_text">${progressText}</p>
        </div>
        <button type="button" class="expand_btn" aria-label="Toggle episodes" title="Toggle episodes">
          <svg class="icon" width="14" height="14" viewBox="0 0 24 24">
            <path d="M8 9l4 4 4-4" stroke="currentColor" stroke-width="2" fill="none" />
          </svg>
        </button>
      </div>
      <div class="episodes">${renderSeasonEpisodes(episodes, { specials })}</div>
    `;
  return seasonDiv;
}

/**
 * Renders show details (title, overview, images, collection button).
 * @param {Object} show - Show object from API
 */
export function renderShowDetails(show) {
  const showContainer = document.getElementById("show-container");

  const collectionBtnClass = show.in_collection
    ? "collection-btn in-collection"
    : "collection-btn";
  const collectionBtnAria = show.in_collection
    ? "Remove from collection"
    : "Add to collection";
  const collectionBtnIcon = show.in_collection
    ? BOOKMARK_FILLED_ICON
    : BOOKMARK_OUTLINE_ICON;

  showContainer.innerHTML = `
    <div class="show_banner-container">
      ${posterImg({ path: show.image_fanart, className: "show_banner-img", eager: true })}
    </div>
    <div class="show_poster-container">
      ${posterImg({
        path: show.image_poster,
        alt: `${show.title} poster`,
        className: "show_poster-img",
        eager: true,
      })}
      <div class="show-top-container">
        <div class="show-title-row">
          <h2>${escapeHtml(show.title)}${show.year ? ` (${escapeHtml(show.year)})` : ""}</h2>
          ${renderPopcornRatingHtml(show.user_rating ?? null)}
        </div>
        ${show.status ? `<p class="status">Status: ${escapeHtml(show.status)}</p>` : ""}
      </div>
    </div>
    <button
      type="button"
      class="${collectionBtnClass}"
      id="collection-btn"
      data-show-id="${show.id}"
      aria-label="${collectionBtnAria}"
      title="${collectionBtnAria}"
    >${collectionBtnIcon}</button>
    <div class="show_other_info-container">
      ${show.tagline ? `<p class="tagline">${escapeHtml(show.tagline)}</p><br>` : ""}
      ${show.overview ? `<p class="overview">${escapeHtml(show.overview)}</p><br>` : ""}
      <div class="more_info-row">
        ${[
          Number.isFinite(parseFloat(show.rating))
            ? `<p class="rating">⭐ ${parseFloat(show.rating).toFixed(1)}</p>`
            : "",
          show.genres ? `<p class="genres">${escapeHtml(show.genres)}</p>` : "",
          show.runtime ? `<p class="runtime">${escapeHtml(show.runtime)} min</p>` : "",
          show.network ? `<p class="network">${escapeHtml(show.network)}</p>` : "",
        ]
          .filter(Boolean)
          .join(" - ")}
      </div>
    </div>
    <div id="seasons"></div>
    <div id="show-notes-mount"></div>
    <div id="related-shows-section" class="related-shows-section" aria-live="polite"></div>
  `;

  const collectionBtn = showContainer.querySelector("#collection-btn");
  if (collectionBtn) {
    collectionBtn.addEventListener("click", async () => {
      const showId = collectionBtn.dataset.showId;
      if (!showId) return;

      const shouldAdd = !collectionBtn.classList.contains("in-collection");

      collectionBtn.disabled = true;

      try {
        const defaultListId = await getDefaultListId();
        await manageCollection(showId, shouldAdd, defaultListId);
        invalidateWatchlistAndStats();

        collectionBtn.innerHTML = shouldAdd
          ? BOOKMARK_FILLED_ICON
          : BOOKMARK_OUTLINE_ICON;
        const nextAria = shouldAdd
          ? "Remove from collection"
          : "Add to collection";
        collectionBtn.setAttribute("aria-label", nextAria);
        collectionBtn.setAttribute("title", nextAria);

        collectionBtn.classList.toggle("in-collection", shouldAdd);
      } catch (error) {
        console.error("Failed to manage collection:", error);
        toastError("Failed to update collection.");
      } finally {
        collectionBtn.disabled = false;
      }
    });
  }

  bindPopcornRating(show.id, show.user_rating ?? null);
  renderShowSeasons(showContainer, show.seasons, show.id);
  renderShowNotesBlock(show.id, show.note);
  void renderRecommendedShows(showContainer, show);
}

function renderShowNotesBlock(showId, preloadedNote) {
  const mount = document.getElementById("show-notes-mount");
  if (!mount) return;

  mount.innerHTML = `
    <section class="show-notes-section" id="show-notes-section" aria-label="Notes">
      <h3 class="show-notes-title">Notes</h3>
      <textarea
        id="show-notes-input"
        class="show-notes-textarea"
        rows="4"
        placeholder="Your notes for this show…"
      ></textarea>
      <div class="show-notes-actions">
        <button type="button" class="btn-secondary" id="show-notes-save">Save note</button>
        <button type="button" class="btn-ghost" id="show-notes-clear">Clear</button>
      </div>
      <p class="show-notes-hint" id="show-notes-status" aria-live="polite"></p>
    </section>
  `;

  setupShowNotes(showId, preloadedNote);
}

async function setupShowNotes(showId, preloadedNote) {
  const input = document.getElementById("show-notes-input");
  const status = document.getElementById("show-notes-status");
  const saveBtn = document.getElementById("show-notes-save");
  const clearBtn = document.getElementById("show-notes-clear");
  if (!input || !saveBtn) return;

  if (preloadedNote !== undefined) {
    if (preloadedNote?.content) input.value = preloadedNote.content;
  } else {
    try {
      const note = await getShowNote(showId);
      if (note?.content) input.value = note.content;
    } catch (err) {
      console.error("load show note:", err);
    }
  }

  saveBtn.addEventListener("click", async () => {
    saveBtn.disabled = true;
    if (status) status.textContent = "Saving…";
    try {
      await saveShowNote(showId, input.value);
      if (status) status.textContent = "Saved";
    } catch (err) {
      if (status) status.textContent = err.message;
    } finally {
      saveBtn.disabled = false;
    }
  });

  clearBtn?.addEventListener("click", async () => {
    input.value = "";
    try {
      await deleteShowNote(showId);
      if (status) status.textContent = "Cleared";
    } catch (err) {
      if (status) status.textContent = err.message;
    }
  });
}

/** Trakt slug preferred for routing / DB lookup; fallback to numeric trakt id. */
function traktShowLookupId(show) {
  if (show.slug_id) return String(show.slug_id).trim();
  if (show.trakt_id != null && show.trakt_id !== "") return String(show.trakt_id);
  return null;
}

const RELATED_SLIDER_THRESHOLD = 6;

/**
 * Loads Trakt related shows and renders them below seasons (grid or slider).
 *
 * @param {HTMLElement} container - #show-container
 * @param {Object} show - Current show from API
 */
async function renderRecommendedShows(container, show) {
  const sectionEl = container.querySelector("#related-shows-section");
  if (!sectionEl) return;

  const lookupId = traktShowLookupId(show);
  if (!lookupId) {
    sectionEl.remove();
    return;
  }

  sectionEl.innerHTML = `<p class="loading-text related-shows-loading">Loading recommendations…</p>`;

  try {
    const { shows } = await getRelatedShows(lookupId, 1, 24);
    const currentTrakt = show.trakt_id != null ? Number(show.trakt_id) : null;
    const filtered = (shows || []).filter((s) => {
      if (currentTrakt == null || !s?.ids?.trakt) return true;
      return Number(s.ids.trakt) !== currentTrakt;
    });

    if (!filtered.length) {
      sectionEl.remove();
      return;
    }

    const useSlider = filtered.length >= RELATED_SLIDER_THRESHOLD;

    const cardsHtml = filtered
      .map((s) => {
        const navId = s.ids?.slug ?? s.ids?.trakt ?? "";
        const safeTitle = escapeHtml(s.title);
        const encNav = encodeURIComponent(String(navId));
        return `
          <div class="discover-card" data-nav-id="${encNav}">
            <div class="discover-card-poster">
              ${posterImg({ path: s.images?.poster?.[0], alt: s.title })}
            </div>
            <p class="discover-card-title">${safeTitle}</p>
            <p class="discover-card-year">${escapeHtml(s.year)}</p>
          </div>`;
      })
      .join("");

    if (useSlider) {
      sectionEl.innerHTML = `
        <section class="discover-section related-shows-inner">
          <h2 class="discover-section-title">Recommended shows</h2>
          <div class="discover-slider-wrapper">
            <button type="button" class="slider-arrow slider-arrow-left" aria-label="Scroll left">&#8249;</button>
            <div class="discover-slider">${cardsHtml}</div>
            <button type="button" class="slider-arrow slider-arrow-right" aria-label="Scroll right">&#8250;</button>
          </div>
        </section>
      `;

      const slider = sectionEl.querySelector(".discover-slider");
      const leftArrow = sectionEl.querySelector(".slider-arrow-left");
      const rightArrow = sectionEl.querySelector(".slider-arrow-right");
      const scrollAmount = 500;

      leftArrow.addEventListener("click", () => {
        slider.scrollBy({ left: -scrollAmount, behavior: "smooth" });
      });
      rightArrow.addEventListener("click", () => {
        slider.scrollBy({ left: scrollAmount, behavior: "smooth" });
      });

      function updateArrowVisibility() {
        const maxScroll = slider.scrollWidth - slider.clientWidth;
        leftArrow.classList.toggle("hidden", slider.scrollLeft <= 0);
        rightArrow.classList.toggle(
          "hidden",
          slider.scrollLeft >= maxScroll - 1
        );
      }
      slider.addEventListener("scroll", updateArrowVisibility);
      requestAnimationFrame(updateArrowVisibility);
    } else {
      sectionEl.innerHTML = `
        <section class="discover-section related-shows-inner">
          <h2 class="discover-section-title">Recommended shows</h2>
          <div class="related-shows-grid">${cardsHtml}</div>
        </section>
      `;
    }

    sectionEl.querySelectorAll(".discover-card").forEach((card) => {
      card.addEventListener("click", () => {
        const enc = card.getAttribute("data-nav-id");
        if (enc) {
          const id = decodeURIComponent(enc);
          location.hash = `show?traktIdentifier=${encodeURIComponent(id)}`;
        }
      });
    });
  } catch (err) {
    console.error("Failed to load related shows:", err);
    sectionEl.innerHTML = `<p class="error-text related-shows-error">Recommendations are unavailable right now.</p>`;
  }
}

/**
 * Renders seasons and episodes of a show.
 * @param {HTMLElement} container - Container element to append seasons to
 * @param {Array} seasons - Show seasons
 * @param {string} showId - Internal show UUID.
 */
/**
 * Captures a season's mark buttons and progress so an optimistic
 * update can be undone if the request fails.
 *
 * @param {HTMLElement|null} seasonDiv
 * @returns {() => void} restore
 */
function snapshotSeason(seasonDiv) {
  if (!seasonDiv) return () => {};
  const buttons = [
    ...seasonDiv.querySelectorAll(".season_mark_btn, .episode button"),
  ].map((b) => ({
    b,
    className: b.className,
    html: b.innerHTML,
    title: b.getAttribute("title"),
    aria: b.getAttribute("aria-label"),
    pressed: b.getAttribute("aria-pressed"),
  }));
  const fill = seasonDiv.querySelector(".progress-bar-fill");
  const text = seasonDiv.querySelector(".progress_text");
  const width = fill?.style.width;
  const label = text?.textContent;
  return () => {
    for (const { b, className, html, title, aria, pressed } of buttons) {
      b.className = className;
      b.innerHTML = html;
      if (title != null) b.setAttribute("title", title);
      if (aria != null) b.setAttribute("aria-label", aria);
      if (pressed != null) b.setAttribute("aria-pressed", pressed);
    }
    if (fill) fill.style.width = width;
    if (text) text.textContent = label;
  };
}

export function renderShowSeasons(container, seasons, showId) {
  const seasonsContainer = container.querySelector("#seasons");
  const seasonsTitle = document.createElement("p");
  seasonsTitle.classList.add("seasons_title");
  seasonsTitle.textContent = "Seasons";
  seasonsContainer.appendChild(seasonsTitle);

  const bingeBar = document.createElement("div");
  bingeBar.className = "binge-bar";
  bingeBar.innerHTML = `
    <span class="binge-bar-label">Binge / focus</span>
    <button type="button" class="binge-bar-btn" data-binge="next">Next</button>
    <button type="button" class="binge-bar-btn" data-binge="count" data-count="3">+3</button>
    <button type="button" class="binge-bar-btn" data-binge="count" data-count="5">+5</button>
  `;
  seasonsContainer.appendChild(bingeBar);

  bingeBar.querySelectorAll(".binge-bar-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const mode =
          btn.getAttribute("data-binge") === "next" ? "next" : "count";
        const episodes = await getEpisodesForBinge(showId);
        const ids = resolveBingeEpisodeIds(episodes, {
          mode,
          count: Number(btn.getAttribute("data-count") || 1),
          hasAired: hasEpisodeAired,
        });
        if (!ids.length) {
          showToast("No aired unwatched episodes to mark.");
          return;
        }
        const result = await markEpisodes(showId, ids, true);
        if (result) {
          // Refresh season UI from local episode state
          ids.forEach((id) => {
            const epDiv = seasonsContainer.querySelector(
              `.episode[data-episode-id="${id}"]`,
            );
            const epBtn = epDiv?.querySelector(EPISODE_MARK_BTN);
            if (epBtn && epBtn.classList.contains("mark-watched")) {
              updateSeasonProgress(epBtn, true);
            }
          });
        }
      } catch (err) {
        console.error(err);
        toastError("Failed to mark episodes.");
      } finally {
        btn.disabled = false;
      }
    });
  });

  // Regular seasons first; specials (season 0) go last.
  const regularSeasons = seasons.filter((s) => !isSpecialsSeason(s));
  const specialSeasons = seasons.filter(isSpecialsSeason);
  [...regularSeasons, ...specialSeasons].forEach((season) => {
    seasonsContainer.appendChild(renderSeason(season));
  });

  seasonsContainer.querySelectorAll(".special-count-chip").forEach((chip) => {
    chip.addEventListener("click", async (event) => {
      event.stopPropagation();
      const episodeId = chip.closest(".episode")?.dataset.episodeId;
      if (!episodeId) return;

      const next = chip.getAttribute("aria-pressed") !== "true";
      chip.disabled = true;
      setSpecialChipState(chip, next);
      try {
        await setSpecialCountInStats(episodeId, next);
        const ep = seasons
          .flatMap((s) => s.episodes || [])
          .find((e) => e.id === episodeId);
        if (ep) ep.count_in_stats = next;
      } catch (err) {
        console.error(err);
        setSpecialChipState(chip, !next);
        toastError("Couldn't update statistics for this special.");
      } finally {
        chip.disabled = false;
      }
    });
  });

  seasonsContainer.querySelectorAll(".expand_btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const seasonDiv = btn.closest(".season");
      const episodesDiv = seasonDiv.querySelector(".episodes");

      episodesDiv.classList.toggle("open");
      btn.classList.toggle("open");
    });
  });

  seasonsContainer
    .querySelectorAll(".episode .mark-watched, .episode .unmark-watched")
    .forEach((btn) => {
      btn.addEventListener("click", async (event) => {
        event.stopPropagation();

        btn.disabled = true;

        const episodeDiv = btn.closest(".episode");
        const episodeId = episodeDiv.dataset.episodeId;
        const markAsWatched = btn.classList.contains("mark-watched");

        // Optimistic: flip the button and season progress right away.
        const restore = snapshotSeason(btn.closest(".season"));
        updateSeasonProgress(btn, markAsWatched);

        try {
          const result = await markEpisodes(showId, [episodeId], markAsWatched);
          if (result?.success === false) throw new Error("markEpisodes failed");
        } catch (err) {
          console.error(err);
          restore();
          toastError(
            markAsWatched
              ? "Couldn't mark the episode as watched."
              : "Couldn't unmark the episode.",
          );
        } finally {
          btn.disabled = false;
        }
      });
    });

  seasonsContainer.querySelectorAll(".episode").forEach((element) => {
    const episodeId = element.getAttribute("data-episode-id");

    const episodeData = seasons
      .flatMap((season) => season.episodes)
      .find((episode) => episode.id === episodeId);

    if (!episodeData) return;

    attachEpisodeInfoHandler(element, { ...episodeData, show_id: showId });
  });

  seasonsContainer.querySelectorAll(".season_mark_btn").forEach((btn) => {
    btn.addEventListener("click", async (event) => {
      event.stopPropagation();

      btn.disabled = true;
      const seasonDiv = btn.closest(".season");
      const markAsWatched = btn.classList.contains("mark-watched");
      const episodeElements = seasonDiv.querySelectorAll(`.episode`);

      const episodeIds = Array.from(episodeElements)
        .filter((epEl) => {
          const epBtn = epEl.querySelector(EPISODE_MARK_BTN);
          if (!epBtn || epBtn.disabled) return false;
          return markAsWatched ? epBtn.classList.contains("mark-watched") : true;
        })
        .map((epEl) => epEl.dataset.episodeId);

      if (!episodeIds.length) {
        btn.disabled = false;
        return;
      }

      const restore = snapshotSeason(seasonDiv);
      updateMarkButton(btn, markAsWatched);
      updateSeasonProgress(btn, markAsWatched, true);

      try {
        const result = await markEpisodes(showId, episodeIds, markAsWatched);
        if (result?.success === false) throw new Error("markEpisodes failed");
      } catch (err) {
        console.error(err);
        restore();
        toastError(
          markAsWatched
            ? "Couldn't mark the season as watched."
            : "Couldn't unmark the season.",
        );
      } finally {
        btn.disabled = false;
      }
    });
  });
}
