import { pgTable, text, timestamp, jsonb, boolean, integer, primaryKey } from 'drizzle-orm/pg-core';

export const usersTable = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email'),
  createdAt: timestamp('created_at').defaultNow().notNull()
});

export const roomsTable = pgTable('rooms', {
  id: text('id').primaryKey(),
  format: text('format').notNull().default('coop4'),
  gameVersion: text('game_version').notNull().default('emerald'),
  hostId: text('host_id').notNull(),
  passwordHash: text('password_hash'),
  rules: jsonb('rules').notNull(),
  teamRoutes: jsonb('team_routes').notNull(),
  auditLog: jsonb('audit_log').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull()
});

export const roomMembersTable = pgTable('room_members', {
  roomId: text('room_id').notNull(),
  userId: text('user_id').notNull(),
  name: text('name').notNull(),
  team: text('team').notNull().default('A'),
  isHost: boolean('is_host').notNull().default(false),
  connected: boolean('connected').notNull().default(true),
  romHash: text('rom_hash'),
  party: jsonb('party').notNull().default([]),
}, (t) => [
  primaryKey({ columns: [t.roomId, t.userId] })
]);
