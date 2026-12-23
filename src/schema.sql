CREATE TABLE IF NOT EXISTS users (
 id IDENTITY_KEY, email TEXT UNIQUE NOT NULL, hash TEXT NOT NULL, first_name TEXT NOT NULL,
 last_name TEXT DEFAULT '', birth TEXT DEFAULT '', phone TEXT DEFAULT '', avatar TEXT DEFAULT '',
 role TEXT DEFAULT 'client' CHECK (role IN ('client','cashier','control','admin')),
 verified INTEGER DEFAULT 0, blocked INTEGER DEFAULT 0, student INTEGER DEFAULT 0, balance INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
 sid TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), csrf TEXT NOT NULL, expires BIGINT NOT NULL, flash TEXT
);
CREATE TABLE IF NOT EXISTS tokens (
 digest TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), purpose TEXT NOT NULL, expires BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS movies (
 id IDENTITY_KEY, title TEXT NOT NULL, original TEXT DEFAULT '', description TEXT NOT NULL,
 duration INTEGER NOT NULL CHECK(duration BETWEEN 1 AND 480), year INTEGER NOT NULL, country TEXT,
 director TEXT, actors TEXT, audio TEXT DEFAULT 'Українська', age INTEGER, rating REAL, cost INTEGER DEFAULT 0,
 poster TEXT DEFAULT '', backdrop TEXT DEFAULT '', trailer TEXT DEFAULT '', artwork INTEGER DEFAULT 0,
 premiere TEXT NOT NULL, status TEXT CHECK(status IN ('now','soon','archive'))
);
CREATE TABLE IF NOT EXISTS genres (id IDENTITY_KEY, name TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS movie_genres (
 movie_id INTEGER REFERENCES movies(id) ON DELETE CASCADE, genre_id INTEGER REFERENCES genres(id), PRIMARY KEY(movie_id,genre_id)
);
CREATE TABLE IF NOT EXISTS halls (
 id IDENTITY_KEY,name TEXT UNIQUE NOT NULL, row_count INTEGER, cols INTEGER, formats TEXT, closed INTEGER DEFAULT 0, picture TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS seats (
 id IDENTITY_KEY, hall_id INTEGER REFERENCES halls(id), row_no INTEGER, num INTEGER,
 kind TEXT CHECK(kind IN ('std','access','vip')),blocked INTEGER DEFAULT 0, UNIQUE(hall_id,row_no,num)
);
CREATE TABLE IF NOT EXISTS shows (
 id IDENTITY_KEY,movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
 hall_id INTEGER NOT NULL REFERENCES halls(id), starts BIGINT, ends BIGINT, available BIGINT, cleanup INTEGER,
 fmt TEXT NOT NULL, base INTEGER, premium INTEGER, canceled INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS slot ON shows(hall_id,starts,available);
CREATE TABLE IF NOT EXISTS tariffs (
 id IDENTITY_KEY, name TEXT, weekdays TEXT, hour_from INTEGER, hour_to INTEGER, extra INTEGER, three_d INTEGER
);
CREATE TABLE IF NOT EXISTS offers (
 id IDENTITY_KEY,name TEXT,detail TEXT,kind TEXT,code TEXT UNIQUE,percent INTEGER CHECK(percent BETWEEN 1 AND 90),starts TEXT,ends TEXT
);
CREATE TABLE IF NOT EXISTS products (
 id IDENTITY_KEY,name TEXT,price INTEGER CHECK(price>0),stock INTEGER CHECK(stock>=0),picture TEXT
);
CREATE TABLE IF NOT EXISTS orders (
 id IDENTITY_KEY,code TEXT UNIQUE NOT NULL,user_id INTEGER REFERENCES users(id),show_id INTEGER REFERENCES shows(id),
 created BIGINT,expires BIGINT,status TEXT CHECK(status IN ('hold','paid','refund','cancel','expired')),
 total INTEGER,discount INTEGER DEFAULT 0,bar INTEGER DEFAULT 0,spent INTEGER DEFAULT 0,earned INTEGER DEFAULT 0,offer TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS expiry ON orders(status,expires);
CREATE TABLE IF NOT EXISTS lines (
 id IDENTITY_KEY,order_id INTEGER NOT NULL REFERENCES orders(id),show_id INTEGER NOT NULL REFERENCES shows(id),
 seat_id INTEGER NOT NULL REFERENCES seats(id),price INTEGER NOT NULL,active INTEGER DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_seat ON lines(show_id,seat_id) WHERE active=1;
CREATE INDEX IF NOT EXISTS order_lines ON lines(order_id);
CREATE TABLE IF NOT EXISTS tickets (
 id IDENTITY_KEY, code TEXT UNIQUE NOT NULL,line_id INTEGER UNIQUE REFERENCES lines(id), price INTEGER, used BIGINT
);
CREATE TABLE IF NOT EXISTS payments (id IDENTITY_KEY,order_id INTEGER UNIQUE REFERENCES orders(id),amount INTEGER,method TEXT,created BIGINT);
CREATE TABLE IF NOT EXISTS refunds (id IDENTITY_KEY,order_id INTEGER UNIQUE REFERENCES orders(id),amount INTEGER,created BIGINT);
CREATE TABLE IF NOT EXISTS items (id IDENTITY_KEY,order_id INTEGER REFERENCES orders(id),product_id INTEGER REFERENCES products(id),name TEXT,qty INTEGER,price INTEGER);
CREATE TABLE IF NOT EXISTS reviews (
 id IDENTITY_KEY,user_id INTEGER REFERENCES users(id),movie_id INTEGER REFERENCES movies(id) ON DELETE CASCADE,
 score INTEGER CHECK(score BETWEEN 1 AND 10),body TEXT,created BIGINT,UNIQUE(user_id,movie_id)
);
CREATE TABLE IF NOT EXISTS favorites (user_id INTEGER REFERENCES users(id),movie_id INTEGER REFERENCES movies(id) ON DELETE CASCADE,PRIMARY KEY(user_id,movie_id));
CREATE TABLE IF NOT EXISTS bonuses (id IDENTITY_KEY,user_id INTEGER REFERENCES users(id),reason TEXT,amount INTEGER,created BIGINT);
CREATE TABLE IF NOT EXISTS notices (id IDENTITY_KEY,user_id INTEGER REFERENCES users(id),body TEXT,created BIGINT);
CREATE TABLE IF NOT EXISTS feedback (id IDENTITY_KEY,email TEXT,body TEXT,answer TEXT DEFAULT '',created BIGINT);
CREATE TABLE IF NOT EXISTS logs (id IDENTITY_KEY,user_id INTEGER REFERENCES users(id),body TEXT,created BIGINT);
