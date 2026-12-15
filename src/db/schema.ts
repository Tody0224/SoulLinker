import { pgTable, text, timestamp, jsonb } from 'drizzle-orm/pg-core';

export const usersTable = pgTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull(),
  usernameLower: text('username_lower').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull()
});

export const roomsTable = pgTable('rooms', {
  id: text('id').primaryKey(),
  roomKey: text('room_key').notNull().unique(),
  format: text('format').notNull().default('coop4'),
  gameVersion: text('game_version').notNull().default('emerald'),
  hostUserId: text('host_user_id').notNull().default(''),
  hostName: text('host_name').notNull().default('Host'),
  passwordHash: text('password_hash'),
  rules: jsonb('rules').notNull(),
  players: jsonb('players').notNull(),
  teamRoutes: jsonb('team_routes').notNull(),
  auditLog: jsonb('audit_log').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull()
});
