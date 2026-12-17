// Where the hand-made landmarks stand. `clear` = radius (m) in which OSM buildings are removed.
// `osm` = OpenStreetMap outlines (type/id) the model is built on: `npm run bake:landmarks` copies them
// into public/landmarks.json, and the city bake leaves out every building standing inside them.
// `parts` = also take every OSM building:part inside the first outline (buildings mapped piece by piece in 3D).
export interface LandmarkSite { id: string; name: string; lat: number; lon: number; clear: number; osm?: readonly string[]; parts?: boolean }

export const LANDMARKS: readonly LandmarkSite[] = [
  { id: 'cn-tower', name: 'CN Tower', lat: 43.64256, lon: -79.38706, clear: 40 },
  { id: 'rogers-centre', name: 'Rogers Centre', lat: 43.64179, lon: -79.38923, clear: 0, osm: ['relation/area15939402'], parts: true },
  { id: 'union-station', name: 'Union Station', lat: 43.64545, lon: -79.38055, clear: 70, osm: ['relation/area29488982'], parts: true },
  { id: 'scotiabank-arena', name: 'Scotiabank Arena', lat: 43.64347, lon: -79.37909, clear: 0, osm: ['relation/area39765170'], parts: true },
  { id: 'old-city-hall', name: 'Old City Hall', lat: 43.65245, lon: -79.38185, clear: 0, osm: ['relation/area6233'], parts: true },
  { id: 'city-hall', name: 'City Hall', lat: 43.65325, lon: -79.38360, clear: 0, osm: ['relation/area397001522'], parts: true },
  { id: 'royal-york', name: 'Royal York Hotel', lat: 43.64600, lon: -79.38120, clear: 0, osm: ['relation/area63456320'], parts: true },
  { id: 'gooderham', name: 'Gooderham Building', lat: 43.64872, lon: -79.37465, clear: 16 },
  { id: 'royal-bank-plaza', name: 'Royal Bank Plaza', lat: 43.64672, lon: -79.37950, clear: 48 },
  { id: 'yonge-dundas', name: 'Yonge-Dundas Square', lat: 43.65605, lon: -79.38062, clear: 68 },
  { id: 'nycc', name: 'Mel Lastman Square', lat: 43.76760, lon: -79.41390, clear: 70 },
  {
    id: 'yorkdale', name: 'Yorkdale', lat: 43.72560, lon: -79.45220, clear: 0,
    osm: [
      'relation/area39774918', // the mall
      'relation/area1357360056', // Simons
      'relation/area382010696', // Parkade E
      'relation/area382626162', // Yorkdale Place offices
      'relation/area87623248', // the subway station's glass tube
      'relation/area410557718',
    ],
  },
  {
    // the Michael Lee-Chin Crystal: aluminium-and-glass shards bursting out of the old museum onto Bloor St
    id: 'rom', name: 'Royal Ontario Museum', lat: 43.66780, lon: -79.39480, clear: 0,
    osm: [
      'relation/area1985433264', 'relation/area1985433266', 'relation/area1985433268', 'relation/area1985433270',
      'relation/area1985433272', 'relation/area1985433274', 'relation/area1985433276', 'relation/area1985433278',
      'relation/area1985433280', 'relation/area1985507742',
      'relation/area1985433262', // the 1914 stone wing one shard sits on
    ],
  },
  { id: 'eaton-centre', name: 'Eaton Centre', lat: 43.65450, lon: -79.38070, clear: 0, osm: ['relation/area8642624'], parts: true },
  { id: 'casa-loma', name: 'Casa Loma', lat: 43.67812, lon: -79.40950, clear: 0, osm: ['relation/area396943332'], parts: true },
  { id: 'st-lawrence', name: 'St. Lawrence Market', lat: 43.64880, lon: -79.37160, clear: 0, osm: ['relation/area49253538', 'relation/area49253908'], parts: true },
  { id: 'queens-park', name: "Queen's Park", lat: 43.66250, lon: -79.39200, clear: 0, osm: ['relation/area30179972'], parts: true },
];
