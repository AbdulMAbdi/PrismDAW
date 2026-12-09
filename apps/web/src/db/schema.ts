import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  Channel,
  RoomSnapshot,
  ShaderUniforms,
  SharedPreviewSnapshot,
  Step,
} from "@prismdaw/shared";

export const roomRoleEnum = pgEnum("room_role", ["HOST", "PERFORMER", "SPECTATOR"]);

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull(),
  avatarColor: text("avatar_color").notNull().default("#22d3ee"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const rooms = pgTable("rooms", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  ownerId: uuid("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  bpm: integer("bpm").notNull().default(124),
  channels: jsonb("channels").$type<Record<string, Channel>>().notNull().default({}),
  shaderUniforms: jsonb("shader_uniforms").$type<ShaderUniforms>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const roomMembers = pgTable(
  "room_members",
  {
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: roomRoleEnum("role").notNull().default("PERFORMER"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.roomId, table.userId] })],
);

export const patterns = pgTable(
  "patterns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull().default("#8b5cf6"),
    lengthSteps: integer("length_steps").notNull().default(16),
    stepsByChannel: jsonb("steps_by_channel").$type<Record<string, Step[]>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("patterns_room_id_idx").on(table.roomId)],
);

export const songClips = pgTable(
  "song_clips",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    patternId: uuid("pattern_id")
      .notNull()
      .references(() => patterns.id, { onDelete: "cascade" }),
    trackIndex: integer("track_index").notNull().default(0),
    startBar: integer("start_bar").notNull().default(0),
    lengthBars: integer("length_bars").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("song_clips_room_id_idx").on(table.roomId)],
);

export const eventLogs = pgTable(
  "event_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("event_logs_room_id_created_at_idx").on(table.roomId, table.createdAt)],
);

export const savedProjects = pgTable(
  "saved_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roomId: text("room_id").notNull(),
    name: text("name").notNull(),
    snapshot: jsonb("snapshot").$type<RoomSnapshot>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("saved_projects_room_id_updated_at_idx").on(table.roomId, table.updatedAt.desc()),
  ],
);

export const sharedPreviews = pgTable(
  "shared_previews",
  {
    id: text("id").primaryKey(),
    snapshot: jsonb("snapshot").$type<SharedPreviewSnapshot>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("shared_previews_created_at_idx").on(table.createdAt.desc())],
);