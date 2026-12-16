// Where the hand-made landmarks stand. `clear` = radius (m) in which OSM buildings are removed.
export const LANDMARKS = [
  { id: 'cn-tower', name: 'CN Tower', lat: 43.64256, lon: -79.38706, clear: 40 },
  { id: 'rogers-centre', name: 'Rogers Centre', lat: 43.64144, lon: -79.38917, clear: 125 },
  { id: 'union-station', name: 'Union Station', lat: 43.64545, lon: -79.38055, clear: 70 },
  { id: 'scotiabank-arena', name: 'Scotiabank Arena', lat: 43.64347, lon: -79.37909, clear: 75 },
  { id: 'nycc', name: 'Mel Lastman Square', lat: 43.76760, lon: -79.41390, clear: 70 },
  { id: 'yorkdale', name: 'Yorkdale', lat: 43.72560, lon: -79.45220, clear: 230 },
] as const;
