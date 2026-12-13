import { getWatchlist } from "../stores/watchlistStore.js";
import { resolveActiveListId } from "../stores/listsStore.js";
import { DICE_ICON } from "../utils/icons.js";
import { formatEpisodeInfo } from "../utils/format.js";
import {
  getTonightPicks,
  generateAndSaveTonightPicks,
  mapPicksToWatchlist,
} from "../api/tonight.js";
import { escapeHtml, posterImg } from "../utils/html.js";

let focusShowIds = new Set();

const COLLAPSED_KEY = "tonight_collapsed";

function isCollapsed() {
  return localStorage.getItem(COLLAPSED_KEY) === "1";
}

function applyCollapsed(section, collapsed) {
  section.classList.toggle("is-collapsed", collapsed);
  const toggle = section.querySelector(".tonight-toggle-btn");
  if (toggle) {
    const label = collapsed ? "Expand Tonight" : "Minimize Tonight";
    toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
    toggle.setAttribute("aria-label", label);
    toggle.setAttribute("title", label);
  }
}

/**
 * Header with title, optional subtitle/shuffle and the minimize toggle.
 * @param {{ subtitle?: string, shuffle?: boolean }} [options]
 */
function renderHeader({ subtitle = "", shuffle = false } = {}) {
  return `
    <div class="tonight-header">
      <div class="tonight-heading-block">
        <h2 class="tonight-title">Tonight</h2>
        ${subtitle ? `<p class="tonight-subtitle">${subtitle}</p>` : ""}
      </div>
      <div class="tonight-actions">
        ${
          shuffle
            ? `<button type="button" class="tonight-shuffle-btn" aria-label="Shuffle tonight picks" title="Shuffle">
          ${DICE_ICON}
        </button>`
            : ""
        }
        <button type="button" class="tonight-toggle-btn" aria-controls="tonight-body">
          <svg class="icon" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 9l4 4 4-4" stroke="currentColor" stroke-width="2" fill="none" />
          </svg>
        </button>
      </div>
    </div>
  `;
}

function bindToggle(section) {
  applyCollapsed(section, isCollapsed());
  section.querySelector(".tonight-toggle-btn")?.addEventListener("click", () => {
    const collapsed = !section.classList.contains("is-collapsed");
    localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
    applyCollapsed(section, collapsed);
  });
}

export function getTonightFocusShowIds() {
  return focusShowIds;
}

/**
 * Renders the “Tonight” focus strip above the watchlist.
 * @param {HTMLElement} main
 */
export async function renderTonightSection(main) {
  let section = main.querySelector("#tonight-section");
  if (!section) {
    section = document.createElement("section");
    section.id = "tonight-section";
    section.className = "tonight-section";
    const watchlist = main.querySelector("#watchlist-container");
    if (watchlist) {
      main.insertBefore(section, watchlist);
    } else {
      main.appendChild(section);
    }
  }

  section.innerHTML = `
    ${renderHeader()}
    <div class="tonight-body" id="tonight-body">
      <p class="tonight-loading">Picking something to watch…</p>
    </div>
  `;
  bindToggle(section);

  const listId = resolveActiveListId();
  const watchlist = getWatchlist();

  let picks = [];
  const saved = await getTonightPicks(listId);
  if (saved?.showIds?.length) {
    picks = mapPicksToWatchlist(watchlist, saved.showIds);
  }

  // Regenerate if empty or all picks left the active list
  if (!picks.length) {
    picks = await generateAndSaveTonightPicks(listId, watchlist, {
      shuffle: false,
    });
  }

  focusShowIds = new Set(picks.map((p) => p.shows?.id).filter(Boolean));

  if (!picks.length) {
    section.innerHTML = `
      ${renderHeader()}
      <div class="tonight-body" id="tonight-body">
        <p class="tonight-empty">Add in-progress shows to this list to get suggestions.</p>
      </div>
    `;
    bindToggle(section);
    return;
  }

  section.innerHTML = `
    ${renderHeader({
      subtitle: "Three shows to focus on — shuffle anytime",
      shuffle: true,
    })}
    <div class="tonight-body tonight-grid" id="tonight-body">
      ${picks
        .map((item) => {
          const ep = item.next_episode;
          const epLabel = ep
            ? formatEpisodeInfo(ep.season_number, ep.episode_number, ep.title)
            : "";
          return `
            <button type="button" class="tonight-card" data-slug="${escapeHtml(item.shows.slug_id)}" data-show-id="${escapeHtml(item.shows.id)}">
              ${posterImg({ path: item.shows.image_poster, className: "tonight-poster" })}
              <span class="tonight-card-meta">
                <span class="tonight-card-title">${escapeHtml(item.shows.title)}</span>
                <span class="tonight-card-ep">${escapeHtml(epLabel)}</span>
              </span>
            </button>
          `;
        })
        .join("")}
    </div>
  `;
  bindToggle(section);

  section.querySelector(".tonight-shuffle-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.classList.add("is-busy");
    try {
      const previous = [...focusShowIds];
      picks = await generateAndSaveTonightPicks(listId, getWatchlist(), {
        shuffle: true,
        previousShowIds: previous,
      });
      focusShowIds = new Set(picks.map((p) => p.shows?.id).filter(Boolean));
      await renderTonightSection(main);
      // Re-render watchlist so focus rings update
      const { renderWatchlist } = await import("./watchlist.js");
      await renderWatchlist();
    } finally {
      btn.disabled = false;
      btn.classList.remove("is-busy");
    }
  });

  section.querySelectorAll(".tonight-card").forEach((card) => {
    card.addEventListener("click", () => {
      const slug = card.getAttribute("data-slug");
      if (slug) location.hash = `show?traktIdentifier=${slug}`;
    });
  });
}
