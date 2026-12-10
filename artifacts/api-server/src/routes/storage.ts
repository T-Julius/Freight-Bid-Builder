import { randomUUID } from "node:crypto";
import { and, arrayContains, eq, or } from "drizzle-orm";
import express, { Router, type IRouter } from "express";
import { CompleteUploadBody, CompleteUploadResponse, RequestUploadUrlBody, RequestUploadUrlResponse } from "@workspace/api-zod";
import { blobsTable, db, jobsTable, loadsTable, trucksTable, uploadsTable } from "@workspace/db";
import { currentUser } from "../lib/auth";

// Photos are stored in Postgres so the app needs no separate file storage service.
// Images are resized in the browser to 1280px before upload, so they stay well under the limit.
const router: IRouter = Router();
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

router.post("/storage/uploads/request-url", async (req, res): Promise<void> => {
  const user = await currentUser(req);
  if (!user) {
    res.status(401).json({ error: "Please sign in before uploading an image." });
    return;
  }
  const parsed = RequestUploadUrlBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { size, contentType } = parsed.data;
  if (!contentType.startsWith("image/") || size > MAX_IMAGE_BYTES) {
    res.status(400).json({ error: "Choose an image smaller than 4 MB." });
    return;
  }
  const objectPath = `/objects/uploads/${user.id}/${randomUUID()}`;
  await db.insert(blobsTable).values({ userId: user.id, objectPath, contentType, size: 0, data: null });
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0];
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "localhost");
  res.json(RequestUploadUrlResponse.parse({ uploadURL: `${proto}://${host}/api/storage/put${objectPath}`, objectPath }));
});

router.put(
  "/storage/put/*objectPath",
  express.raw({ type: () => true, limit: MAX_IMAGE_BYTES }),
  async (req, res): Promise<void> => {
    const user = await currentUser(req);
    if (!user) {
      res.status(401).json({ error: "Please sign in before uploading an image." });
      return;
    }
    const rawPath = req.params.objectPath;
    const objectPath = `/${Array.isArray(rawPath) ? rawPath.join("/") : rawPath}`;
    const body = req.body as Buffer;
    if (!objectPath.startsWith(`/objects/uploads/${user.id}/`) || !Buffer.isBuffer(body) || body.length === 0) {
      res.status(400).json({ error: "The image upload is invalid." });
      return;
    }
    const updated = await db.update(blobsTable)
      .set({ data: body, size: body.length, contentType: String(req.headers["content-type"] || "image/jpeg") })
      .where(and(eq(blobsTable.objectPath, objectPath), eq(blobsTable.userId, user.id)))
      .returning({ id: blobsTable.id });
    if (!updated.length) {
      res.status(404).json({ error: "Upload slot not found. Please try again." });
      return;
    }
    res.status(200).json({ ok: true });
  },
);

router.post("/storage/uploads/complete", async (req, res): Promise<void> => {
  const user = await currentUser(req);
  if (!user) {
    res.status(401).json({ error: "Please sign in before saving an uploaded image." });
    return;
  }
  const parsed = CompleteUploadBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const input = parsed.data;
  if (!input.objectPath.startsWith(`/objects/uploads/${user.id}/`) || !input.contentType.startsWith("image/")) {
    res.status(400).json({ error: "The uploaded image details are invalid." });
    return;
  }
  const [blob] = await db.select({ size: blobsTable.size }).from(blobsTable)
    .where(and(eq(blobsTable.objectPath, input.objectPath), eq(blobsTable.userId, user.id))).limit(1);
  if (!blob || !blob.size) {
    res.status(400).json({ error: "The image has not finished uploading yet." });
    return;
  }
  const [upload] = await db.insert(uploadsTable).values({
    userId: user.id,
    objectPath: input.objectPath,
    name: input.name.slice(0, 240),
    size: blob.size,
    contentType: input.contentType,
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
  }).returning();
  if (!upload) {
    res.status(500).json({ error: "Image details could not be saved." });
    return;
  }
  res.status(201).json(CompleteUploadResponse.parse({
    id: upload.id,
    objectPath: upload.objectPath,
    url: `/api/storage${upload.objectPath}`,
    name: upload.name,
    contentType: upload.contentType,
    latitude: upload.latitude,
    longitude: upload.longitude,
    createdAt: upload.createdAt,
  }));
});

router.get("/storage/objects/*objectPath", async (req, res): Promise<void> => {
  const user = await currentUser(req);
  if (!user) {
    res.status(401).json({ error: "Sign in to view this image." });
    return;
  }
  const rawPath = req.params.objectPath;
  const objectPath = `/objects/${Array.isArray(rawPath) ? rawPath.join("/") : rawPath}`;
  const [blob] = await db.select().from(blobsTable).where(eq(blobsTable.objectPath, objectPath)).limit(1);
  if (!blob || !blob.data || !(await canViewImage(user, blob.userId, objectPath))) {
    res.status(404).json({ error: "Image not found." });
    return;
  }
  res.setHeader("Content-Type", blob.contentType);
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.end(blob.data);
});

// Who may see an image: its uploader, an admin, anyone signed in for load and truck photos
// (operators browse loads and shippers compare trucks), and only the two parties for job photos.
async function canViewImage(user: { id: number; role: string }, ownerId: number, objectPath: string): Promise<boolean> {
  if (user.role === "admin" || user.id === ownerId) return true;
  const [load] = await db.select({ id: loadsTable.id }).from(loadsTable)
    .where(arrayContains(loadsTable.photos, [objectPath])).limit(1);
  if (load) return true;
  const [truck] = await db.select({ id: trucksTable.id }).from(trucksTable)
    .where(eq(trucksTable.photoUrl, objectPath)).limit(1);
  if (truck) return true;
  const [job] = await db.select({ id: jobsTable.id }).from(jobsTable)
    .where(and(
      or(eq(jobsTable.shipperId, user.id), eq(jobsTable.operatorId, user.id)),
      or(arrayContains(jobsTable.pickupPhotos, [objectPath]), arrayContains(jobsTable.deliveryPhotos, [objectPath])),
    )).limit(1);
  return Boolean(job);
}

export default router;
