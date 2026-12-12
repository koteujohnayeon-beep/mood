const API_KEY_STORAGE = "mood-youtube-api-key";
const YOUTUBE_SEARCH_URL = "https://www.googleapis.com/youtube/v3/search";
const YOUTUBE_EMBED_URL = "https://www.youtube-nocookie.com/embed/";

const searchForm = document.querySelector("#search-form");
const searchInput = document.querySelector("#search-input");
const resultsGrid = document.querySelector("#results-grid");
const resultsTitle = document.querySelector("#results-title");
const resultsKicker = document.querySelector("#results-kicker");
const resultCount = document.querySelector("#result-count");
const messageBanner = document.querySelector("#message-banner");
const emptyState = document.querySelector("#empty-state");
const settingsDialog = document.querySelector("#settings-dialog");
const settingsForm = document.querySelector("#settings-form");
const apiKeyInput = document.querySelector("#api-key-input");
const settingsError = document.querySelector("#settings-error");
const removeKeyButton = document.querySelector("#remove-key");
const connectionLabel = document.querySelector("#connection-label");
const youtubePlayer = document.querySelector("#youtube-player");
const playerPlaceholder = document.querySelector("#player-placeholder");
const nowPlayingTitle = document.querySelector("#now-playing-title");
const nowPlayingChannel = document.querySelector("#now-playing-channel");

let apiKey = localStorage.getItem(API_KEY_STORAGE) || "";
let activeSearchController;

function updateConnectionStatus() {
  connectionLabel.textContent = apiKey ? "YouTube 연결 준비 완료" : "YouTube 연결 설정 필요";
  document.querySelector(".status-dot").style.background = apiKey ? "var(--accent)" : "#e0a961";
  document.querySelector(".status-dot").style.boxShadow = apiKey
    ? "0 0 10px rgba(196, 240, 100, .35)"
    : "0 0 10px rgba(224, 169, 97, .35)";
}

function showSettings() {
  apiKeyInput.value = apiKey;
  settingsError.textContent = "";
  removeKeyButton.hidden = !apiKey;
  settingsDialog.showModal();
  apiKeyInput.focus();
}

function showMessage(message) {
  messageBanner.textContent = message;
  messageBanner.hidden = false;
}

function clearMessage() {
  messageBanner.textContent = "";
  messageBanner.hidden = true;
}

function makeTrackCard(item) {
  const videoId = item.id && item.id.videoId;
  if (!videoId || !/^[\w-]{11}$/.test(videoId)) return null;

  const title = item.snippet && item.snippet.title;
  const channelTitle = item.snippet && item.snippet.channelTitle;
  const thumbnails = item.snippet && item.snippet.thumbnails;
  const thumbnailUrl = thumbnails && (
    (thumbnails.medium && thumbnails.medium.url) ||
    (thumbnails.high && thumbnails.high.url) ||
    (thumbnails.default && thumbnails.default.url)
  );
  if (!title || !channelTitle || !thumbnailUrl) return null;

  const card = document.createElement("article");
  card.className = "track-card";
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.setAttribute("aria-label", `${title} - ${channelTitle} 재생`);
  card.addEventListener("click", () => playVideo(videoId, title, channelTitle));
  card.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      playVideo(videoId, title, channelTitle);
    }
  });

  const thumbnailWrap = document.createElement("div");
  thumbnailWrap.className = "track-thumbnail-wrap";
  const thumbnail = document.createElement("img");
  thumbnail.className = "track-thumbnail";
  thumbnail.src = thumbnailUrl;
  thumbnail.alt = "";
  thumbnail.loading = "lazy";
  thumbnailWrap.append(thumbnail);

  const playBadge = document.createElement("span");
  playBadge.className = "track-play";
  playBadge.setAttribute("aria-hidden", "true");
  playBadge.innerHTML = '<svg viewBox="0 0 16 16"><path d="M4 2.8c0-.7.8-1.1 1.4-.7l8.1 5a1 1 0 0 1 0 1.7l-8.1 5c-.6.4-1.4 0-1.4-.7z"/></svg>';
  thumbnailWrap.append(playBadge);

  const trackTitle = document.createElement("p");
  trackTitle.className = "track-title";
  trackTitle.textContent = title;
  const trackChannel = document.createElement("p");
  trackChannel.className = "track-channel";
  trackChannel.textContent = channelTitle;
  card.append(thumbnailWrap, trackTitle, trackChannel);
  return card;
}

function playVideo(videoId, title, channelTitle) {
  const params = new URLSearchParams({
    autoplay: "1",
    playsinline: "1",
    rel: "0",
  });
  youtubePlayer.src = `${YOUTUBE_EMBED_URL}${encodeURIComponent(videoId)}?${params}`;
  youtubePlayer.hidden = false;
  playerPlaceholder.hidden = true;
  nowPlayingTitle.textContent = title;
  nowPlayingChannel.textContent = channelTitle;
}

function getApiErrorMessage(error) {
  const reason = error && error.error && error.error.errors && error.error.errors[0]
    ? error.error.errors[0].reason
    : "";
  if (reason === "keyInvalid") return "API 키가 올바르지 않습니다. 설정을 확인해 주세요.";
  if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") {
    return "오늘의 YouTube 검색 한도를 초과했습니다. 잠시 후 다시 이용해 주세요.";
  }
  if (reason === "accessNotConfigured" || reason === "serviceDisabled") {
    return "Google Cloud 프로젝트에서 YouTube Data API v3를 사용 설정해 주세요.";
  }
  if (reason === "keyExpired") return "API 키가 만료되었습니다. 새 키를 설정해 주세요.";
  return "YouTube 검색에 실패했습니다. API 키와 네트워크 연결을 확인해 주세요.";
}

async function searchVideos(query) {
  if (!apiKey) {
    showSettings();
    showMessage("검색을 시작하려면 먼저 YouTube API 키를 설정해 주세요.");
    return;
  }

  if (activeSearchController) activeSearchController.abort();
  activeSearchController = new AbortController();
  const { signal } = activeSearchController;

  clearMessage();
  resultsGrid.replaceChildren();
  emptyState.hidden = true;
  resultCount.textContent = "";
  resultsKicker.textContent = "SEARCHING YOUTUBE";
  resultsTitle.textContent = `“${query}” 검색 중`;

  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoCategoryId: "10",
    videoEmbeddable: "true",
    maxResults: "9",
    q: query,
    key: apiKey,
  });

  try {
    const response = await fetch(`${YOUTUBE_SEARCH_URL}?${params}`, { signal });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 403 && data.error && data.error.errors && data.error.errors[0].reason === "keyInvalid") {
        localStorage.removeItem(API_KEY_STORAGE);
        apiKey = "";
        updateConnectionStatus();
      }
      throw data;
    }

    const cards = (data.items || []).map(makeTrackCard).filter(Boolean);
    resultsGrid.replaceChildren(...cards);
    resultsKicker.textContent = "SEARCH RESULTS";
    resultsTitle.textContent = cards.length ? `“${query}” 검색 결과` : "검색 결과가 없어요";
    resultCount.textContent = cards.length ? `${cards.length}곡` : "";
    emptyState.hidden = cards.length > 0;

    if (!cards.length) {
      emptyState.querySelector(".empty-title").textContent = "다른 검색어로 다시 찾아보세요";
      emptyState.querySelector(".empty-description").textContent = "검색어를 바꾸거나 아티스트 이름을 입력해 보세요.";
    }
  } catch (error) {
    if (error.name === "AbortError") return;
    resultsKicker.textContent = "SEARCH UNAVAILABLE";
    resultsTitle.textContent = "검색을 완료하지 못했어요";
    emptyState.hidden = false;
    emptyState.querySelector(".empty-title").textContent = "잠시 후 다시 시도해 주세요";
    emptyState.querySelector(".empty-description").textContent = "API 키, API 사용 설정, 일일 검색 한도를 확인해 주세요.";
    showMessage(getApiErrorMessage(error));
  }
}

searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = searchInput.value.trim();
  if (!query) {
    searchInput.focus();
    return;
  }
  searchVideos(query);
});

document.querySelectorAll(".quick-search").forEach((button) => {
  button.addEventListener("click", () => {
    searchInput.value = button.dataset.query || "";
    searchForm.requestSubmit();
  });
});

document.querySelector("#settings-button").addEventListener("click", showSettings);
document.querySelector("#top-settings-button").addEventListener("click", showSettings);
document.querySelector("#close-settings").addEventListener("click", () => settingsDialog.close());

settingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = apiKeyInput.value.trim();
  if (!value) {
    settingsError.textContent = "API 키를 입력해 주세요.";
    apiKeyInput.focus();
    return;
  }

  apiKey = value;
  localStorage.setItem(API_KEY_STORAGE, apiKey);
  updateConnectionStatus();
  settingsDialog.close();
  clearMessage();
});

removeKeyButton.addEventListener("click", () => {
  localStorage.removeItem(API_KEY_STORAGE);
  apiKey = "";
  apiKeyInput.value = "";
  updateConnectionStatus();
  settingsDialog.close();
});

settingsDialog.addEventListener("click", (event) => {
  if (event.target === settingsDialog) settingsDialog.close();
});

updateConnectionStatus();
emptyState.hidden = false;
