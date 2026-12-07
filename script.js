// ===== Настройки =====
// 'trilogy' — общий демо-ключ, он часто упирается в лимит запросов.
// Свой бесплатный ключ: https://www.omdbapi.com/apikey.aspx
const OMDB_API_KEY = 'trilogy';
const OMDB_URL = 'https://www.omdbapi.com/';
const PAGE_SIZE = 9;          // карточек на странице сайта
const MAX_OMDB_PAGES = 3;     // сколько страниц (по 10 фильмов) берём у OMDb
const DETAILS_BATCH_SIZE = 5; // сколько запросов за деталями шлём одновременно
const NO_DATA = '—';

// Какое поле фильма использовать для каждой сортировки
const SORT_KEYS = { year: 'year', rating: 'rating', length: 'runtimeMinutes' };

// Ответы OMDb, которые значат "ничего не найдено", а не "сломалось"
const OMDB_EMPTY_ERRORS = ['Movie not found!', 'Too many results.'];

// Стартовая коллекция (как на референсе)
const DEFAULT_MOVIES = Array.from({ length: 27 }, (_, i) => ({
  id: `hyper-${i + 1}`,
  title: 'Hypernormalisation',
  year: 2016,
  runtimeMinutes: 166,
  rating: 8.4,
  plot: 'We live in a time of great uncertainty and confusion. Events keep happening that seem inexplicable and out of control. Donald Trump, Brexit, the War in Syria, the endless migrant crisis, random bomb attacks. And those who are supposed to be in power are paralysed - they have no idea what to do. This film is the epic story of how we got to this strange place. It explains not only why these chaotic events are happening - but also why we, and our politicians, cannot understand them.',
  actors: 'Adam Curtis',
  awards: 'Movie of the Year (nominated), Diversity in Media Awards, 2017'
}));

// ===== Состояние =====
const state = {
  movies: [...DEFAULT_MOVIES],
  sortBy: null,      // 'year' | 'rating' | 'length' | null
  selectedId: null,
  currentPage: 1,
  notice: ''         // сообщение для пользователя (ошибка, резервный источник)
};

let searchToken = 0;            // номер последнего поиска (защита от "гонки" запросов)
const detailsCache = new Map(); // imdbID -> фильм с деталями, чтобы не грузить повторно

// ===== Элементы страницы =====
const appWrapper = document.getElementById('appWrapper');
const moviesGrid = document.getElementById('moviesGrid');
const paginationEl = document.getElementById('pagination');
const searchForm = document.getElementById('searchForm');
const searchInput = document.getElementById('searchInput');
const closeSidebarBtn = document.getElementById('closeSidebar');
const sortButtons = document.querySelectorAll('.sort-pill');

const detailPlot = document.getElementById('detailPlot');
const detailActors = document.getElementById('detailActors');
const detailAwards = document.getElementById('detailAwards');

// ===== Маленькие помощники =====
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// 166 -> "2h 46m"; нет данных -> "—"
function formatMinutes(mins) {
  if (!mins) return NO_DATA;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// "166 min" -> 166, "N/A" -> null
function parseMinutes(str) {
  const match = String(str || '').match(/\d+/);
  return match ? parseInt(match[0], 10) : null;
}

// "2016–2018" -> 2016, "N/A" -> null
function parseYear(str) {
  const match = String(str || '').match(/\d{4}/);
  return match ? parseInt(match[0], 10) : null;
}

// "8.4" -> 8.4, "N/A" -> null
function parseRating(str) {
  const n = parseFloat(str);
  return Number.isFinite(n) ? n : null;
}

function textOrFallback(value, fallback) {
  return value && value !== 'N/A' ? value : fallback;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Выполняет fn для элементов небольшими пачками, чтобы не засыпать API запросами
async function mapInBatches(items, batchSize, fn) {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    results.push(...(await Promise.all(batch.map(fn))));
  }
  return results;
}

// ===== OMDb API =====
function omdbUrl(params) {
  return `${OMDB_URL}?${new URLSearchParams({ apikey: OMDB_API_KEY, ...params })}`;
}

// Одна страница поиска. "Не найдено" -> пустой список, остальные ошибки -> throw
async function fetchOmdbPage(query, page) {
  const data = await fetchJson(omdbUrl({ s: query, type: 'movie', page }));
  if (data.Response === 'True') return data;
  if (OMDB_EMPTY_ERRORS.includes(data.Error)) return { Search: [], totalResults: '0' };
  throw new Error(data.Error || 'OMDb error');
}

// Собираем фильм из краткой записи поиска (item) и подробностей (details)
function buildOmdbMovie(item, details = {}) {
  return {
    id: item.imdbID,
    title: details.Title || item.Title,
    year: parseYear(details.Year || item.Year),
    runtimeMinutes: parseMinutes(details.Runtime),
    rating: parseRating(details.imdbRating),
    plot: textOrFallback(details.Plot, 'No plot description available for this title.'),
    actors: textOrFallback(details.Actors, 'Cast information unavailable'),
    awards: textOrFallback(details.Awards, 'No recorded awards')
  };
}

async function fetchOmdbDetails(item) {
  if (detailsCache.has(item.imdbID)) return detailsCache.get(item.imdbID);

  try {
    const details = await fetchJson(omdbUrl({ i: item.imdbID, plot: 'full' }));
    if (details.Response !== 'True') throw new Error(details.Error);
    const movie = buildOmdbMovie(item, details);
    detailsCache.set(item.imdbID, movie);
    return movie;
  } catch {
    // Не удалось получить детали: показываем то, что есть, и не кэшируем
    return buildOmdbMovie(item);
  }
}

async function fetchFromOmdb(query) {
  const first = await fetchOmdbPage(query, 1);
  const items = [...first.Search];

  const total = parseInt(first.totalResults, 10) || items.length;
  const pagesCount = Math.min(MAX_OMDB_PAGES, Math.ceil(total / 10));
  const extraPages = Array.from({ length: Math.max(0, pagesCount - 1) }, (_, i) => i + 2);

  const extraResults = await Promise.all(
    extraPages.map((p) => fetchOmdbPage(query, p).then((d) => d.Search).catch(() => []))
  );
  extraResults.forEach((list) => items.push(...list));

  // Убираем дубликаты по imdbID
  const unique = [...new Map(items.map((item) => [item.imdbID, item])).values()];
  return mapInBatches(unique, DETAILS_BATCH_SIZE, fetchOmdbDetails);
}

// ===== Резерв: iTunes Search API (рейтингов там нет) =====
async function fetchFromItunes(query) {
  const params = new URLSearchParams({ term: query, entity: 'movie', limit: 30 });
  const data = await fetchJson(`https://itunes.apple.com/search?${params}`);

  return (data.results || [])
    .filter((m) => m.trackName)
    .map((m, i) => ({
      id: `itunes-${m.trackId ?? i}`,
      title: m.trackName,
      year: m.releaseDate ? new Date(m.releaseDate).getFullYear() : null,
      runtimeMinutes: m.trackTimeMillis ? Math.round(m.trackTimeMillis / 60000) : null,
      rating: null,
      plot: m.longDescription || m.shortDescription || 'No plot summary available.',
      actors: m.artistName || 'Cast unavailable',
      awards: [m.primaryGenreName, m.contentAdvisoryRating].filter(Boolean).join(' • ') || 'No recorded awards'
    }));
}

// ===== Поиск =====
async function searchMovies(query) {
  const trimmed = query.trim();
  const token = ++searchToken; // новый поиск делает все старые ответы неактуальными

  state.currentPage = 1;
  state.notice = '';
  setSelected(null);

  if (!trimmed) {
    state.movies = [...DEFAULT_MOVIES];
    render();
    return;
  }

  moviesGrid.innerHTML = statusBanner(`Searching "${trimmed}"...`);

  let movies = [];
  let notice = '';

  try {
    movies = await fetchFromOmdb(trimmed);
  } catch (omdbError) {
    console.warn('OMDb не сработал, пробуем iTunes:', omdbError);
    try {
      movies = await fetchFromItunes(trimmed);
      notice = 'OMDb is unavailable — showing iTunes results (no IMDb ratings).';
    } catch (itunesError) {
      console.error('iTunes тоже не сработал:', itunesError);
      notice = 'Could not load movies. Check your connection and try again.';
    }
  }

  if (token !== searchToken) return; // пока грузили, начался другой поиск

  state.movies = movies;
  state.notice = notice;
  render();
}

// ===== Сортировка и страницы =====
// Лучшие (новые / высокий рейтинг / длинные) — первыми, фильмы без данных — в конец
function getSortedMovies() {
  const list = [...state.movies];
  const key = SORT_KEYS[state.sortBy];
  if (!key) return list;
  return list.sort((a, b) => (b[key] ?? -1) - (a[key] ?? -1));
}

// [1, 2, 3, '...', 9] — вокруг текущей страницы всегда есть соседи
function getPageList(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);

  const pages = new Set([1, total, current - 1, current, current + 1]);
  if (current <= 2) pages.add(3);
  if (current >= total - 1) pages.add(total - 2);

  const sorted = [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const result = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) result.push('...');
    result.push(p);
  });
  return result;
}

// ===== Боковая панель =====
function setSelected(movie) {
  state.selectedId = movie ? movie.id : null;
  appWrapper.classList.toggle('sidebar-open', Boolean(movie));

  if (movie) {
    detailPlot.textContent = movie.plot;
    detailActors.textContent = movie.actors;
    detailAwards.textContent = movie.awards;
  }
}

// ===== Отрисовка =====
function statusBanner(text) {
  return `<div class="status-banner">${escapeHtml(text)}</div>`;
}

function renderCard(movie) {
  const isSelected = movie.id === state.selectedId;
  const rating = movie.rating !== null ? movie.rating.toFixed(1) : NO_DATA;

  return `
    <article class="movie-card ${isSelected ? 'selected' : ''}" data-id="${escapeHtml(movie.id)}">
      <h3 class="movie-title">${escapeHtml(movie.title)}</h3>
      <div class="movie-meta">${movie.year ?? NO_DATA}</div>
      <div class="movie-meta">${formatMinutes(movie.runtimeMinutes)}</div>
      <div class="movie-rating">
        <span>IMDb rating: ${rating}</span>
        <svg class="star-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>
        </svg>
      </div>
      <div class="dots-row" aria-hidden="true">
        <span class="dot"></span>
        <span class="dot"></span>
        <span class="dot"></span>
      </div>
    </article>
  `;
}

function renderGrid(pageMovies) {
  const banner = state.notice ? statusBanner(state.notice) : '';

  if (!pageMovies.length) {
    moviesGrid.innerHTML = state.notice ? banner : statusBanner('No movies found. Try another title.');
    return;
  }

  moviesGrid.innerHTML = banner + pageMovies.map(renderCard).join('');
}

function renderPagination(totalPages) {
  const current = state.currentPage;

  const prev = Math.max(1, current - 1);
  const next = Math.min(totalPages, current + 1);

  const pageButtons = getPageList(current, totalPages)
    .map((p) =>
      p === '...'
        ? '<span class="page-dots">...</span>'
        : `<button type="button" class="page-btn ${p === current ? 'active' : ''}" data-page="${p}">${p}</button>`
    )
    .join('');

  paginationEl.innerHTML = `
    <button type="button" class="page-btn" data-page="${prev}" aria-label="Previous page">&lsaquo;</button>
    ${pageButtons}
    <button type="button" class="page-btn" data-page="${next}" aria-label="Next page">&rsaquo;</button>
  `;
}

function render() {
  const sorted = getSortedMovies();
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  state.currentPage = Math.min(state.currentPage, totalPages);

  const start = (state.currentPage - 1) * PAGE_SIZE;
  renderGrid(sorted.slice(start, start + PAGE_SIZE));
  renderPagination(totalPages);
}

// ===== События =====
searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  searchMovies(searchInput.value);
});

sortButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const sortType = btn.dataset.sort;
    const turnOff = state.sortBy === sortType; // повторный клик снимает сортировку

    state.sortBy = turnOff ? null : sortType;
    sortButtons.forEach((b) => b.classList.toggle('active', b === btn && !turnOff));

    state.currentPage = 1;
    setSelected(null);
    render();
  });
});

// Один обработчик на всю сетку вместо отдельного на каждую карточку
moviesGrid.addEventListener('click', (e) => {
  const card = e.target.closest('.movie-card');
  if (!card) return;

  const movie = state.movies.find((m) => m.id === card.dataset.id);
  if (!movie) return;

  setSelected(state.selectedId === movie.id ? null : movie);
  render();
});

paginationEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-page]');
  if (!btn) return;

  const page = Number(btn.dataset.page);
  if (page === state.currentPage) return;

  state.currentPage = page;
  setSelected(null);
  render();
});

closeSidebarBtn.addEventListener('click', () => {
  setSelected(null);
  render();
});

// Первичный рендер
render();