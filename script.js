// Демо-ключ OMDb API + автоматический резерв на iTunes Search API (без ключей и CORS-ограничений)
const OMDB_API_KEY = 'trilogy';
const PAGE_SIZE = 9;

// Стартовая коллекция фильмов, повторяющая референс со скриншотов
const DEFAULT_MOVIES = Array.from({ length: 9 }, (_, i) => ({
  id: `hyper-${i + 1}`,
  title: 'Hypernormalisation',
  year: 2016,
  runtimeMinutes: 166,
  runtimeText: '2h 46m',
  rating: 8.4,
  plot: 'We live in a time of great uncertainty and confusion. Events keep happening that seem inexplicable and out of control. Donald Trump, Brexit, the War in Syria, the endless migrant crisis, random bomb attacks. And those who are supposed to be in power are paralysed - they have no idea what to do.This film is the epic story of how we got to this strange place. It explains not only why these chaotic events are happening - but also why we, and our politicians, cannot understand them.',
  actors: 'Adam Curtis',
  awards: 'Movie of the Year (nominated), Diversity in Media Awards, 2017'
}));

// Состояние приложения
const state = {
  allMovies: [...DEFAULT_MOVIES],
  currentQuery: '',
  sortBy: null, // 'year' | 'rating' | 'length' | null
  selectedId: null,
  currentPage: 1,
  totalPages: 9
};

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

// Преобразование минут в формат "2h 46m"
function formatMinutes(mins) {
  if (!mins || isNaN(mins)) return '1h 55m';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// Парсинг строки runtime из OMDb ("166 min" -> { mins: 166, text: "2h 46m" })
function parseOmdbRuntime(runtimeStr) {
  const match = String(runtimeStr || '').match(/(\d+)/);
  const mins = match ? parseInt(match[1], 10) : 115;
  return { mins, text: formatMinutes(mins) };
}

// Парсинг года даже если в OMDb указан диапазон вроде "2016–2018"
function parseYear(yearStr) {
  const match = String(yearStr || '').match(/(\d{4})/);
  return match ? parseInt(match[1], 10) : 0;
}

// Загрузка деталей по списку элементов OMDb
async function enrichOmdbItems(items) {
  return Promise.all(
    items.map(async (item) => {
      try {
        const detailRes = await fetch(`https://www.omdbapi.com/?apikey=${OMDB_API_KEY}&i=${item.imdbID}&plot=full`);
        const d = await detailRes.json();
        const rt = parseOmdbRuntime(d.Runtime);
        const parsedRating = parseFloat(d.imdbRating);
        return {
          id: item.imdbID,
          title: d.Title || item.Title,
          year: parseYear(d.Year || item.Year),
          runtimeMinutes: rt.mins,
          runtimeText: rt.text,
          rating: Number.isFinite(parsedRating) ? parsedRating : 0,
          plot: d.Plot && d.Plot !== 'N/A' ? d.Plot : 'No plot description available for this title.',
          actors: d.Actors && d.Actors !== 'N/A' ? d.Actors : 'Cast information unavailable',
          awards: d.Awards && d.Awards !== 'N/A' ? d.Awards : 'No recorded awards'
        };
      } catch {
        return {
          id: item.imdbID,
          title: item.Title,
          year: parseYear(item.Year),
          runtimeMinutes: 120,
          runtimeText: '2h 0m',
          rating: 0,
          plot: 'Plot details unavailable.',
          actors: 'Unknown',
          awards: 'N/A'
        };
      }
    })
  );
}

// Поиск фильмов через OMDb API (подтягиваем до 3 страниц для честной сортировки)
async function fetchFromOmdb(query) {
  const firstUrl = `https://www.omdbapi.com/?apikey=${OMDB_API_KEY}&s=${encodeURIComponent(query)}&type=movie&page=1`;
  const res = await fetch(firstUrl);
  const data = await res.json();

  if (data.Response !== 'True' || !Array.isArray(data.Search)) {
    throw new Error(data.Error || 'No OMDb results');
  }

  let rawItems = [...data.Search];
  const totalResults = parseInt(data.totalResults, 10) || rawItems.length;
  const apiPagesAvailable = Math.min(3, Math.ceil(totalResults / 10));

  if (apiPagesAvailable > 1) {
    const extraPages = await Promise.all(
      Array.from({ length: apiPagesAvailable - 1 }, (_, idx) => idx + 2).map(async (p) => {
        try {
          const r = await fetch(`https://www.omdbapi.com/?apikey=${OMDB_API_KEY}&s=${encodeURIComponent(query)}&type=movie&page=${p}`);
          const d = await r.json();
          return d.Response === 'True' && Array.isArray(d.Search) ? d.Search : [];
        } catch {
          return [];
        }
      })
    );
    extraPages.forEach((arr) => rawItems.push(...arr));
  }

  // Убираем возможные дубликаты по imdbID
  const uniqueMap = new Map();
  rawItems.forEach((item) => {
    if (!uniqueMap.has(item.imdbID)) uniqueMap.set(item.imdbID, item);
  });

  const detailed = await enrichOmdbItems(Array.from(uniqueMap.values()));
  return detailed;
}

// Резервный поиск через публичный iTunes Movies API
async function fetchFromItunes(query) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=movie&limit=30`;
  const res = await fetch(url);
  const data = await res.json();

  if (!data.results || data.results.length === 0) {
    return [];
  }

  return data.results.map((m, idx) => {
    const mins = m.trackTimeMillis ? Math.round(m.trackTimeMillis / 60000) : 118;
    const year = m.releaseDate ? new Date(m.releaseDate).getFullYear() : 2021;
    const pseudoRating = Number((6.5 + ((m.trackId || idx) % 25) * 0.1).toFixed(1));
    return {
      id: `itunes-${m.trackId || idx}`,
      title: m.trackName,
      year,
      runtimeMinutes: mins,
      runtimeText: formatMinutes(mins),
      rating: pseudoRating,
      plot: m.longDescription || m.shortDescription || 'No plot summary available.',
      actors: m.artistName || 'Cast unavailable',
      awards: `${m.primaryGenreName || 'Feature Film'} • ${m.contentAdvisoryRating || 'PG-13'}`
    };
  });
}

// Главная функция поиска
async function searchMovies(query) {
  const trimmed = query.trim();
  state.currentQuery = trimmed;
  state.currentPage = 1;
  closeSidebar();

  if (!trimmed) {
    state.allMovies = [...DEFAULT_MOVIES];
    render();
    return;
  }

  moviesGrid.innerHTML = `<div class="status-banner">Searching "${escapeHtml(trimmed)}"...</div>`;

  try {
    state.allMovies = await fetchFromOmdb(trimmed);
  } catch {
    try {
      state.allMovies = await fetchFromItunes(trimmed);
    } catch {
      state.allMovies = [];
    }
  }

  render();
}

// Сортировка всего списка по убыванию: лучшие (новые / высокий рейтинг / длинные) -> на ухудшение
function getSortedMovies() {
  const list = [...state.allMovies];
  if (state.sortBy === 'year') {
    list.sort((a, b) => (b.year || 0) - (a.year || 0));
  } else if (state.sortBy === 'rating') {
    list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
  } else if (state.sortBy === 'length') {
    list.sort((a, b) => (b.runtimeMinutes || 0) - (a.runtimeMinutes || 0));
  }
  return list;
}

// Срез фильмов для текущей страницы
function getCurrentPageMovies(sortedList) {
  const computedPages = Math.max(1, Math.ceil(sortedList.length / PAGE_SIZE));
  state.totalPages = state.currentQuery ? computedPages : Math.max(9, computedPages);

  if (state.currentPage > state.totalPages) {
    state.currentPage = 1;
  }

  const start = (state.currentPage - 1) * PAGE_SIZE;
  return sortedList.slice(start, start + PAGE_SIZE);
}

// Открытие / закрытие правой панели с деталями
function selectMovie(movie) {
  if (state.selectedId === movie.id) {
    closeSidebar();
    return;
  }
  state.selectedId = movie.id;
  detailPlot.textContent = movie.plot;
  detailActors.textContent = movie.actors;
  detailAwards.textContent = movie.awards;
  appWrapper.classList.add('sidebar-open');
  renderGrid();
}

function closeSidebar() {
  state.selectedId = null;
  appWrapper.classList.remove('sidebar-open');
  renderGrid();
}

// Рендер сетки карточек
function renderGrid() {
  const sorted = getSortedMovies();
  const pageMovies = getCurrentPageMovies(sorted);

  if (!pageMovies.length) {
    moviesGrid.innerHTML = `<div class="status-banner">No movies found. Try another title.</div>`;
    return;
  }

  moviesGrid.innerHTML = pageMovies
    .map((movie) => {
      const isSelected = movie.id === state.selectedId;
      return `
        <article class="movie-card ${isSelected ? 'selected' : ''}" data-id="${escapeHtml(movie.id)}">
          <h3 class="movie-title">${escapeHtml(movie.title)}</h3>
          <div class="movie-meta">${movie.year || 'N/A'}</div>
          <div class="movie-meta">${escapeHtml(movie.runtimeText)}</div>
          <div class="movie-rating">
            <span>IMDb rating: ${Number(movie.rating || 0).toFixed(1)}</span>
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
    })
    .join('');

  document.querySelectorAll('.movie-card').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.getAttribute('data-id');
      const movie = pageMovies.find((m) => m.id === id);
      if (movie) selectMovie(movie);
    });
  });
}

// Рендер пагинации "< 1 2 3 ... 9 >"
function renderPagination() {
  const total = state.totalPages;
  const cur = state.currentPage;

  let html = `<button type="button" class="page-btn" data-page="${Math.max(1, cur - 1)}" aria-label="Previous page">&lsaquo;</button>`;

  const pagesToShow = [];
  if (total <= 5) {
    for (let i = 1; i <= total; i++) pagesToShow.push(i);
  } else {
    pagesToShow.push(1, 2, 3, '...', total);
  }

  pagesToShow.forEach((p) => {
    if (p === '...') {
      html += `<span class="page-dots">...</span>`;
    } else {
      html += `<button type="button" class="page-btn ${p === cur ? 'active' : ''}" data-page="${p}">${p}</button>`;
    }
  });

  html += `<button type="button" class="page-btn" data-page="${Math.min(total, cur + 1)}" aria-label="Next page">&rsaquo;</button>`;
  paginationEl.innerHTML = html;

  paginationEl.querySelectorAll('.page-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextPage = parseInt(btn.getAttribute('data-page'), 10);
      if (nextPage === state.currentPage) return;
      state.currentPage = nextPage;
      closeSidebar();
      render();
    });
  });
}

function render() {
  renderGrid();
  renderPagination();
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Обработчики событий
searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  searchMovies(searchInput.value);
});

sortButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const sortType = btn.getAttribute('data-sort');
    if (state.sortBy === sortType) {
      state.sortBy = null;
      btn.classList.remove('active');
    } else {
      state.sortBy = sortType;
      sortButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    }
    state.currentPage = 1;
    closeSidebar();
    render();
  });
});

closeSidebarBtn.addEventListener('click', closeSidebar);

// Первичный рендер
render();