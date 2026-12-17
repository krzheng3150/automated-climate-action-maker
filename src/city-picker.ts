/// <reference types="chrome" />

import { STORAGE_KEYS } from './index';
import { searchCities, CITIES, type GazetteerCity } from './civic/cities';
import { TIMEZONE_COORDS } from './civic/region';

export interface CityOverride {
  city: string;
  lat: number;
  lng: number;
  country: string;
  source: 'typeahead' | 'geolocation' | 'timezone-default';
}

const GEO_DENIED_KEY = 'geoPermissionDenied';

function detectTimezoneCity(): GazetteerCity | null {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const coords = TIMEZONE_COORDS[tz];
  if (!coords) return null;
  let nearest: GazetteerCity | null = null;
  let bestDist = Infinity;
  for (const city of CITIES) {
    const dlat = city.lat - coords.lat;
    const dlng = city.lng - coords.lng;
    const dist = dlat * dlat + dlng * dlng;
    if (dist < bestDist) {
      bestDist = dist;
      nearest = city;
    }
  }
  return nearest;
}

function snapToNearestCity(lat: number, lng: number): GazetteerCity | null {
  let nearest: GazetteerCity | null = null;
  let bestDist = Infinity;
  for (const city of CITIES) {
    const dlat = city.lat - lat;
    const dlng = city.lng - lng;
    const dist = dlat * dlat + dlng * dlng;
    if (dist < bestDist) {
      bestDist = dist;
      nearest = city;
    }
  }
  return nearest;
}

export interface CityPickerOptions {
  container: HTMLElement;
  onSelect?: (city: CityOverride | null) => void;
  showGeolocation?: boolean;
  startLocked?: boolean;
}

export async function mountCityPicker(opts: CityPickerOptions): Promise<void> {
  const { container, onSelect, showGeolocation = true, startLocked = false } = opts;

  const storageData = await chrome.storage.local.get([
    STORAGE_KEYS.USER_CITY_OVERRIDE,
    GEO_DENIED_KEY,
  ]);
  let saved = storageData[STORAGE_KEYS.USER_CITY_OVERRIDE] as CityOverride | undefined;
  const geoDenied = !!storageData[GEO_DENIED_KEY];

  // Auto-detect from timezone if no city saved
  if (!saved) {
    const tzCity = detectTimezoneCity();
    if (tzCity) {
      saved = {
        city: tzCity.name,
        lat: tzCity.lat,
        lng: tzCity.lng,
        country: tzCity.country,
        source: 'timezone-default',
      };
      await chrome.storage.local.set({ [STORAGE_KEYS.USER_CITY_OVERRIDE]: saved });
      onSelect?.(saved);
    }
  }

  const wrapper = document.createElement('div');
  wrapper.className = 'city-picker';

  // --- Locked view: shows current city + Edit button ---
  const lockedView = document.createElement('div');
  lockedView.className = 'city-picker-locked';

  const lockedHeader = document.createElement('div');
  lockedHeader.className = 'city-picker-locked-header';

  const lockedInfo = document.createElement('div');
  lockedInfo.className = 'city-picker-locked-info';

  const lockedLabel = document.createElement('span');
  lockedLabel.className = 'city-picker-locked-label';
  lockedLabel.textContent = 'Your City';

  const lockedCity = document.createElement('span');
  lockedCity.className = 'city-picker-locked-city';
  lockedCity.textContent = saved ? `${saved.city}, ${saved.country}` : 'Not set';

  const lockedSource = document.createElement('span');
  lockedSource.className = 'city-picker-locked-source';
  if (saved?.source === 'timezone-default') {
    lockedSource.textContent = 'auto-detected from timezone';
  } else if (saved?.source === 'geolocation') {
    lockedSource.textContent = 'detected from location';
  }

  lockedInfo.appendChild(lockedLabel);
  lockedInfo.appendChild(lockedCity);
  if (lockedSource.textContent) lockedInfo.appendChild(lockedSource);
  lockedHeader.appendChild(lockedInfo);

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'city-picker-edit-btn';
  editBtn.textContent = 'Edit';
  lockedHeader.appendChild(editBtn);

  lockedView.appendChild(lockedHeader);
  wrapper.appendChild(lockedView);

  // --- Editing view: input + listbox + geo ---
  const editView = document.createElement('div');
  editView.className = 'city-picker-edit';

  const editLabel = document.createElement('div');
  editLabel.className = 'city-picker-label';
  editLabel.textContent = 'Your City';
  editView.appendChild(editLabel);

  const editDesc = document.createElement('div');
  editDesc.className = 'city-picker-desc';
  editDesc.textContent = 'Helps show nearby civic actions';
  editView.appendChild(editDesc);

  const inputWrap = document.createElement('div');
  inputWrap.className = 'city-picker-input-wrap';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'city-picker-input';
  input.placeholder = 'Type a city name...';
  input.setAttribute('role', 'combobox');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'city-picker-listbox');

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'city-picker-clear';
  clearBtn.textContent = '×';
  clearBtn.title = 'Clear city';
  clearBtn.hidden = true;

  inputWrap.appendChild(input);
  inputWrap.appendChild(clearBtn);
  editView.appendChild(inputWrap);

  const listbox = document.createElement('ul');
  listbox.id = 'city-picker-listbox';
  listbox.className = 'city-picker-listbox';
  listbox.setAttribute('role', 'listbox');
  listbox.hidden = true;
  editView.appendChild(listbox);

  const statusEl = document.createElement('div');
  statusEl.className = 'city-picker-status';
  editView.appendChild(statusEl);

  // Geolocation button — only on full-tab pages (welcome), not the popup
  if (showGeolocation && 'geolocation' in navigator) {
    const geoBtn = document.createElement('button');
    geoBtn.type = 'button';
    geoBtn.className = 'city-picker-geo-btn';
    geoBtn.textContent = 'Use my location';

    const geoHint = document.createElement('div');
    geoHint.className = 'city-picker-geo-hint';
    geoHint.hidden = true;

    if (geoDenied) {
      geoHint.textContent = 'Location was previously blocked. Click to try again, or re-enable in your browser: lock icon → Site settings → Location → Allow';
      geoHint.hidden = false;
    }

    geoBtn.addEventListener('click', () => {
      geoBtn.disabled = true;
      geoBtn.textContent = 'Detecting...';
      geoHint.hidden = true;
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const nearest = snapToNearestCity(pos.coords.latitude, pos.coords.longitude);
          if (nearest) {
            const override: CityOverride = {
              city: nearest.name,
              lat: nearest.lat,
              lng: nearest.lng,
              country: nearest.country,
              source: 'geolocation',
            };
            await chrome.storage.local.set({
              [STORAGE_KEYS.USER_CITY_OVERRIDE]: override,
              [GEO_DENIED_KEY]: false,
            });
            input.value = `${nearest.name}, ${nearest.country}`;
            clearBtn.hidden = false;
            statusEl.textContent = `Set to ${nearest.name}`;
            lockedCity.textContent = `${nearest.name}, ${nearest.country}`;
            lockedSource.textContent = 'detected from location';
            listbox.hidden = true;
            input.setAttribute('aria-expanded', 'false');
            onSelect?.(override);
          }
          geoBtn.disabled = false;
          geoBtn.textContent = 'Use my location';
        },
        async (err) => {
          if (err.code === 1) {
            await chrome.storage.local.set({ [GEO_DENIED_KEY]: true });
            geoBtn.disabled = true;
            geoBtn.textContent = 'Location blocked';
            geoHint.textContent = 'To re-enable: click the lock icon in the address bar → Site settings → Location → Allow, then reload this page';
            geoHint.hidden = false;
          } else {
            geoBtn.disabled = false;
            geoBtn.textContent = 'Use my location';
            statusEl.textContent = 'Could not determine location';
          }
        },
        { timeout: 10000 }
      );
    });

    editView.appendChild(geoBtn);
    editView.appendChild(geoHint);
  }

  // In popup (no geo button): show hint if user previously blocked geolocation
  if (!showGeolocation && geoDenied && !saved) {
    const popupHint = document.createElement('div');
    popupHint.className = 'city-picker-geo-hint';
    popupHint.textContent = 'Auto-detect was blocked. To re-enable, visit the ACAM welcome page and allow location access.';
    editView.appendChild(popupHint);
  }

  wrapper.appendChild(editView);
  container.replaceChildren(wrapper);

  // --- Toggle locked/edit views ---
  function setLocked(locked: boolean): void {
    lockedView.hidden = !locked;
    editView.hidden = locked;
    if (!locked) input.focus();
  }

  setLocked(startLocked && !!saved);

  editBtn.addEventListener('click', () => setLocked(false));

  // Populate input from saved value
  if (saved) {
    input.value = `${saved.city}, ${saved.country}`;
    clearBtn.hidden = false;
    statusEl.textContent = saved.source === 'timezone-default' ? 'Auto-detected from timezone' : '';
  }

  let activeIndex = -1;

  function renderResults(cities: GazetteerCity[]): void {
    listbox.replaceChildren();
    activeIndex = -1;
    if (cities.length === 0) {
      listbox.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    for (let i = 0; i < cities.length; i++) {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.className = 'city-picker-option';
      li.dataset['index'] = String(i);

      const nameSpan = document.createElement('span');
      nameSpan.className = 'city-option-name';
      nameSpan.textContent = cities[i].name;

      const countrySpan = document.createElement('span');
      countrySpan.className = 'city-option-country';
      countrySpan.textContent = cities[i].country;

      li.appendChild(nameSpan);
      li.appendChild(countrySpan);
      listbox.appendChild(li);
    }
    listbox.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  async function selectCity(city: GazetteerCity): Promise<void> {
    const override: CityOverride = {
      city: city.name,
      lat: city.lat,
      lng: city.lng,
      country: city.country,
      source: 'typeahead',
    };
    await chrome.storage.local.set({ [STORAGE_KEYS.USER_CITY_OVERRIDE]: override });
    input.value = `${city.name}, ${city.country}`;
    clearBtn.hidden = false;
    statusEl.textContent = `Set to ${city.name}`;
    lockedCity.textContent = `${city.name}, ${city.country}`;
    lockedSource.textContent = '';
    listbox.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    onSelect?.(override);
    if (startLocked) setLocked(true);
  }

  let debounce: ReturnType<typeof setTimeout> | null = null;

  input.addEventListener('input', () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      const q = input.value;
      if (q.length < 2) {
        renderResults([]);
        return;
      }
      const results = searchCities(q);
      renderResults(results);
    }, 150);
  });

  input.addEventListener('keydown', (e) => {
    const items = listbox.querySelectorAll('.city-picker-option');
    if (!items.length || listbox.hidden) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = Math.min(activeIndex + 1, items.length - 1);
      updateActive(items);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = Math.max(activeIndex - 1, 0);
      updateActive(items);
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      e.preventDefault();
      const idxStr = (items[activeIndex] as HTMLElement).dataset['index'];
      const idx = Number(idxStr);
      const q = input.value.trim().toLowerCase();
      const results = searchCities(q);
      if (results[idx]) selectCity(results[idx]);
    } else if (e.key === 'Escape') {
      listbox.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      if (startLocked) setLocked(true);
    }
  });

  function updateActive(items: NodeListOf<Element>): void {
    items.forEach((el, i) => {
      el.classList.toggle('active', i === activeIndex);
      if (i === activeIndex) {
        input.setAttribute('aria-activedescendant', el.id || '');
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  listbox.addEventListener('click', (e) => {
    const li = (e.target as HTMLElement).closest('.city-picker-option') as HTMLElement | null;
    if (!li) return;
    const idx = Number(li.dataset['index']);
    const q = input.value.trim().toLowerCase();
    const results = searchCities(q);
    if (results[idx]) selectCity(results[idx]);
  });

  clearBtn.addEventListener('click', async () => {
    await chrome.storage.local.remove(STORAGE_KEYS.USER_CITY_OVERRIDE);
    input.value = '';
    clearBtn.hidden = true;
    statusEl.textContent = 'City cleared';
    lockedCity.textContent = 'Not set';
    lockedSource.textContent = '';
    onSelect?.(null);
  });

  document.addEventListener('click', (e) => {
    if (!wrapper.contains(e.target as Node)) {
      listbox.hidden = true;
      input.setAttribute('aria-expanded', 'false');
    }
  });
}
