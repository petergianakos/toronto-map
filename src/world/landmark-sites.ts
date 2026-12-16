// Where the hand-made landmarks stand. `clear` = radius (m) in which OSM buildings are removed.
export const LANDMARKS = [
  { id: 'cn-tower', name: 'CN Tower', lat: 43.64256, lon: -79.38706, clear: 40 },
  { id: 'rogers-centre', name: 'Rogers Centre', lat: 43.64144, lon: -79.38917, clear: 125 },
  { id: 'union-station', name: 'Union Station', lat: 43.64545, lon: -79.38055, clear: 70 },
  { id: 'scotiabank-arena', name: 'Scotiabank Arena', lat: 43.64347, lon: -79.37909, clear: 75 },
  { id: 'old-city-hall', name: 'Old City Hall', lat: 43.65245, lon: -79.38185, clear: 62 },
  { id: 'city-hall', name: 'City Hall', lat: 43.65370, lon: -79.38420, clear: 92 },
  { id: 'royal-york', name: 'Royal York Hotel', lat: 43.64575, lon: -79.38320, clear: 48 },
  { id: 'gooderham', name: 'Gooderham Building', lat: 43.64872, lon: -79.37465, clear: 16 },
  { id: 'royal-bank-plaza', name: 'Royal Bank Plaza', lat: 43.64672, lon: -79.37950, clear: 48 },
  { id: 'yonge-dundas', name: 'Yonge-Dundas Square', lat: 43.65605, lon: -79.38062, clear: 68 },
  { id: 'nycc', name: 'Mel Lastman Square', lat: 43.76760, lon: -79.41390, clear: 70 },
  { id: 'yorkdale', name: 'Yorkdale', lat: 43.72560, lon: -79.45220, clear: 230 },
] as const;
