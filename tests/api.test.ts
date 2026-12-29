import './env';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AddressInfo } from 'node:net';
import { Server } from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import app from '../src/app';
import { config } from '../src/config';
import { Blog } from '../src/modules/blogs/blog.model';
import { Program } from '../src/modules/programs/program.model';
import { User } from '../src/modules/users/user.model';

/** Runs the real API against a real MongoDB (TEST_MONGO_SERVER, by default the local one) */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const HEIC = fs.readFileSync(path.join(__dirname, 'fixtures/photo.heic'));
const uploadDir = path.resolve(process.cwd(), config.upload.dir);

let server: Server;
let base: string;
let token: string;

type Fields = Record<string, string | { name: string; data: Buffer; type: string } | Array<{ name: string; data: Buffer; type: string }>>;
const png = (name = 'a.png') => ({ name, data: PNG, type: 'image/png' });
const heic = { name: 'IMG_1.HEIC', data: HEIC, type: 'application/octet-stream' };

const call = async (method: string, url: string, body?: Fields | string, auth = true) => {
  let payload: FormData | string | undefined;
  if (typeof body === 'string') payload = body;
  else if (body) {
    payload = new FormData();
    for (const [key, value] of Object.entries(body)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (typeof item === 'string') payload.append(key, item);
        else payload.append(key, new Blob([item.data], { type: item.type }), item.name);
      }
    }
  }
  const response = await fetch(`${base}${url}`, {
    method,
    body: payload,
    headers: {
      ...(auth ? { Authorization: `Bearer ${token}` } : {}),
      ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, body: (await response.json()) as any };
};

const filesOnDisk = () => fs.readdirSync(uploadDir).filter((name) => name !== 'private').sort();
const copies = () => mongoose.connection.db.collection('uploads.files').countDocuments();
const nameOf = (url: string) => path.basename(url);
/** Files are removed right after the answer is sent */
const eventually = async (check: () => unknown | Promise<unknown>) => {
  for (let i = 0; ; i += 1) {
    try {
      await check();
      return;
    } catch (error) {
      if (i === 40) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
};

const program = (title: string, extra: Fields = {}): Fields => ({
  title,
  subtitle: 'উপশিরোনাম',
  video: 'https://youtu.be/dQw4w9WgXcQ',
  description: 'বিবরণ',
  thumbnail: png(),
  media: png(),
  ...extra,
});

before(async () => {
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 3000 });
  assert.equal(mongoose.connection.db.databaseName, 'darulquran_automated_tests');
  await mongoose.connection.db.dropDatabase();
  await Promise.all([Program.init(), Blog.init(), User.init()]);
  await User.create({ fullName: 'Test Admin', email: 'admin@example.com', role: 'admin', passwordHash: await bcrypt.hash('Admin12345!', 4) });
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const login = await call('POST', '/auth/login', JSON.stringify({ identifier: 'admin@example.com', password: 'Admin12345!' }), false);
  token = login.body.data?.accessToken ?? login.body.accessToken;
  assert.ok(token, JSON.stringify(login.body));
});

after(async () => {
  server?.close();
  server?.closeAllConnections();
  await mongoose.connection.db?.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

test('programs: Bengali title, stable slug, cleared field, files follow the record', async () => {
  const created = await call('POST', '/programs', program('নলকূপ স্থাপন', { area: 'ঢাকা' }));
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.data.slug, 'nalakup-sthapan');
  const again = await call('POST', '/programs', program('নলকূপ স্থাপন'));
  assert.equal(again.body.data.slug, 'nalakup-sthapan-1');

  const { id, media, thumbnail } = created.body.data;
  const updated = await call('PUT', `/programs/${id}`, {
    title: 'নতুন শিরোনাম',
    area: '',
    existingMedia: JSON.stringify([]),
    media: png(),
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.data.slug, 'nalakup-sthapan');
  assert.equal(updated.body.data.area, null);
  await eventually(() => assert.ok(!filesOnDisk().includes(nameOf(media[0]))));
  assert.ok(filesOnDisk().includes(nameOf(thumbnail)));

  await call('DELETE', `/programs/${id}`);
  await call('DELETE', `/programs/${again.body.data.id}`);
  await eventually(async () => {
    assert.deepEqual(filesOnDisk(), []);
    assert.equal(await copies(), 0);
  });
});

test('programs: list options that make no sense fall back to the default', async () => {
  const list = await call('GET', '/programs?page=-3&limit=abc&sort=$where&order=x', undefined, false);
  assert.equal(list.status, 200);
  assert.equal(list.body.pagination.page, 1);
  assert.equal(list.body.pagination.limit, 10);
});

test('blogs: a broken keep list deletes nothing, a kept image stays, delete removes all', async () => {
  const created = await call('POST', '/blogs', {
    title: 'ব্লগ', excerpt: 'সংক্ষেপ', date: '2026-01-01', fullContent: 'লেখা', images: [png(), png()],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { id, images } = created.body.data;

  const broken = await call('PUT', `/blogs/${id}`, { existingImages: '[broken', images: png() });
  assert.equal(broken.status, 400);
  await eventually(() => assert.equal(filesOnDisk().length, 2));

  // The first image is also the thumbnail, so dropping it from the images must not delete it
  const kept = await call('PUT', `/blogs/${id}`, { existingImages: JSON.stringify([`https://api.example.org/api/v1${images[1]}`]) });
  assert.deepEqual(kept.body.data.images, [images[1]]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(filesOnDisk().length, 2);

  await call('DELETE', `/blogs/${id}`);
  await eventually(() => assert.deepEqual(filesOnDisk(), []));
});

test('gallery: HEIC is stored as JPEG, a category rename moves its photos', async () => {
  const category = await call('POST', '/gallery-category', JSON.stringify({ title: 'মসজিদ' }));
  const created = await call('POST', '/gallery', { title: 'ছবি', category: 'মসজিদ', type: 'image', media: heic });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { id, media } = created.body.data;
  assert.match(media, /\.jpg$/);
  assert.deepEqual([...fs.readFileSync(path.join(uploadDir, nameOf(media))).subarray(0, 3)], [0xff, 0xd8, 0xff]);
  assert.deepEqual(filesOnDisk(), [nameOf(media)]);

  const renamed = await call('PUT', `/gallery-category/${category.body.data.id}`, JSON.stringify({ title: 'মসজিদ ভবন' }));
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  // Saving the edit form without a new file sends the stored address back
  const edited = await call('PUT', `/gallery/${id}`, { title: 'নতুন', type: 'image', media: `/api${media}` });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.data.media, media);
  assert.equal(edited.body.data.category, 'মসজিদ ভবন');
  assert.deepEqual(filesOnDisk(), [nameOf(media)]);

  await call('DELETE', `/gallery/${id}`);
  await eventually(() => assert.deepEqual(filesOnDisk(), []));
});

test('a photo that cannot be read, or a refused form, leaves no file behind', async () => {
  const bad = await call('POST', '/gallery', {
    title: 'x', category: 'x', type: 'image', media: { ...heic, data: Buffer.from('not a photo') },
  });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /HEIC/);
  assert.equal((await call('POST', '/gallery', { title: 'x', media: png() })).status, 400);
  await eventually(async () => {
    assert.deepEqual(filesOnDisk(), []);
    assert.equal(await copies(), 0);
  });
});

test('hero: text can be removed, a replaced picture is deleted', async () => {
  const created = await call('POST', '/hero-images', { title: 'শিরোনাম', description: 'বিবরণ', image: png() });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { id, image } = created.body.data;
  const updated = await call('PUT', `/hero-images/${id}`, { title: '', image: png() });
  assert.equal(updated.body.data.title, null, JSON.stringify(updated.body));
  assert.equal(updated.body.data.description, 'বিবরণ');
  await eventually(() => assert.ok(!filesOnDisk().includes(nameOf(image)) && filesOnDisk().length === 1));
  await call('DELETE', `/hero-images/${id}`);
});

test('donation categories: the picture can be replaced under either field name', async () => {
  const created = await call('POST', '/donation-categories', {
    title: 'যাকাত', subtitle: 's', video: 'https://youtu.be/dQw4w9WgXcQ', description: 'd',
    expenseCategory: 'খাদ্য', amount: '[500]', formTitle: 'f', formDescription: 'fd', image: png(),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { id, slug, thumbnail } = created.body.data;
  assert.equal(slug, 'jakat');
  const updated = await call('PUT', `/donation-categories/${id}`, { title: 'যাকাত তহবিল', image: png() });
  assert.notEqual(updated.body.data.thumbnail, thumbnail);
  assert.equal(updated.body.data.slug, 'jakat');
  await call('DELETE', `/donation-categories/${id}`);
});

test('bad requests are answered as such', async () => {
  assert.equal((await call('GET', '/programs/not-an-id', undefined, false)).status, 404);
  assert.equal((await call('POST', '/contact', '{broken', false)).status, 400);
  assert.equal((await call('POST', '/contact', JSON.stringify({ message: 'x'.repeat(1_200_000) }), false)).status, 413);
});

test('cancelled member payments can be listed', async () => {
  await mongoose.connection.db.collection('memberapplications').insertMany([
    { name: 'a', paymentStatus: 'cancel', createdAt: new Date() },
    { name: 'b', paymentStatus: 'completed', createdAt: new Date() },
  ]);
  const list = await call('GET', '/members?paymentStatus=cancel');
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.data.map((item: { name: string }) => item.name), ['a']);
});
