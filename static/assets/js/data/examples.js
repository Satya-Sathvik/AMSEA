/**
 * The eleven application types AMSEA has a reference design for (amsea/engine/domains.py), plus one that has none.
 * `fields` and `action` are what the reference design contains, so the pages only promise what a build can deliver.
 */
export const EXAMPLES = [
  { id: 'movie', icon: 'movie', name: 'Movie booking', app: 'CineBook', text: 'Browse shows and book seats', action: 'Book seats',
    prompt: 'Build a movie ticket booking application with user login, movie search and seat booking.',
    fields: ['title', 'genre', 'show time', 'duration', 'price', 'available seats'] },
  { id: 'food', icon: 'food', name: 'Food ordering', app: 'QuickBite', text: 'A menu with categories, prices and orders', action: 'Add to order',
    prompt: 'Online food delivery app with menu categories, ratings, cart orders and delivery address',
    fields: ['name', 'category', 'description', 'price', 'stock', 'rating'] },
  { id: 'library', icon: 'library', name: 'Library management', app: 'BookNest', text: 'A book catalogue members borrow from', action: 'Borrow',
    prompt: 'Build a library management system where users can browse books, search by category and borrow available books.',
    fields: ['title', 'author', 'genre', 'ISBN', 'copies available'] },
  { id: 'task', icon: 'task', name: 'Task management', app: 'TaskFlow', text: 'Tasks with status, priority and due dates', action: null,
    prompt: 'A todo / task manager with priorities and due dates',
    fields: ['title', 'status', 'priority', 'description', 'due date'] },
  { id: 'hotel', icon: 'hotel', name: 'Hotel booking', app: 'StayEase', text: 'Rooms, nightly prices and reservations', action: 'Reserve',
    prompt: 'Hotel room reservation system with check-in dates and an admin panel',
    fields: ['name', 'room type', 'description', 'price per night', 'rooms available'] },
  { id: 'hospital', icon: 'hospital', name: 'Hospital appointments', app: 'MediCare', text: 'Doctors, fees and open slots', action: 'Book appointment',
    prompt: 'Doctor appointment booking portal for a hospital',
    fields: ['name', 'specialization', 'experience', 'consultation fee', 'slots available'] },
  { id: 'event', icon: 'event', name: 'Event management', app: 'EventHub', text: 'Concerts and workshops with tickets', action: 'Get tickets',
    prompt: 'Event management website where people browse concerts and workshops and get tickets until an event sells out',
    fields: ['title', 'category', 'venue', 'event date', 'price', 'tickets available'] },
  { id: 'course', icon: 'course', name: 'Course management', app: 'CampusHub', text: 'Course registration with limited seats', action: 'Enroll',
    prompt: 'College course registration portal for students with limited seats',
    fields: ['title', 'department', 'instructor', 'credits', 'seats available'] },
  { id: 'rental', icon: 'rental', name: 'Vehicle rental', app: 'DriveNow', text: 'Vehicles by type, fuel and daily price', action: 'Rent',
    prompt: 'Vehicle rental service where customers compare cars by type and daily price and rent an available one',
    fields: ['model', 'category', 'fuel type', 'price per day', 'units available'] },
  { id: 'shop', icon: 'shop', name: 'Shopping', app: 'ShopSphere', text: 'Products that sell while stock lasts', action: 'Buy now',
    prompt: 'Online shopping store where customers browse products by category, search and buy items while stock lasts',
    fields: ['name', 'category', 'description', 'price', 'stock'] },
  { id: 'blog', icon: 'blog', name: 'Blogging', app: 'InkWell', text: 'Articles that readers browse and search', action: null,
    prompt: 'A blogging platform where authors publish posts and readers browse and search articles by category',
    fields: ['title', 'category', 'author', 'content'] },
];

/** Shown under the composer. The last one has no reference design: the model designs the data model from scratch. */
export const STARTERS = [
  ...['movie', 'food', 'hotel', 'library', 'hospital', 'course', 'task'].map(id => EXAMPLES.find(e => e.id === id)),
  { id: 'custom', icon: 'plant', name: 'Plant collection', text: 'Something without a reference design', prompt: 'An app to track my plant collection called GreenLeaf' },
];

/** Same order as PREFERRED_MODELS in amsea/core/llm.py. */
export const MODELS = [
  ['qwen2.5-coder:14b', 'Highest quality, slow on a free Colab GPU'], ['qwen2.5-coder:7b', 'The Colab notebook’s default'],
  ['qwen2.5:7b', ''], ['llama3.1:8b', ''], ['qwen2.5-coder:3b', ''], ['qwen2.5:3b', ''], ['llama3.2:3b', ''],
  ['qwen2.5-coder:1.5b', 'Fits a laptop without a GPU'], ['qwen2.5:1.5b', ''],
];
