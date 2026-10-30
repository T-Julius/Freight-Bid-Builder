import { Readable } from "node:stream";
import { eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { CompleteUploadBody, CompleteUploadResponse, RequestUploadUrlBody, RequestUploadUrlResponse } from "@workspace/api-zod";
import { db, uploadsTable } from "@workspace/db";
import { currentUser } from "../lib/auth";
import { ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage";

const router: IRouter = Router();
const storage = new ObjectStorageService();
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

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
  const { name, size, contentType } = parsed.data;
  if (!contentType.startsWith("image/") || size > MAX_IMAGE_BYTES) {
    res.status(400).json({ error: "Choose an image smaller than 10 MB." });
    return;
  }
  try {
    const uploadURL = await storage.getObjectEntityUploadURL(user.id);
    const objectPath = storage.normalizeObjectEntityPath(uploadURL);
    res.json(RequestUploadUrlResponse.parse({ uploadURL, objectPath }));
    req.log.info({ userId: user.id, fileName: name, size }, "Created image upload URL");
  } catch (error) {
    req.log.error({ err: error }, "Could not create image upload URL");
    res.status(500).json({ error: "Could not prepare the image upload." });
  }
});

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
  const ownerPrefix = `/objects/uploads/${user.id}/`;
  if (!input.objectPath.startsWith(ownerPrefix) || input.size > MAX_IMAGE_BYTES || !input.contentType.startsWith("image/")) {
    res.status(400).json({ error: "The uploaded image details are invalid." });
    return;
  }
  try {
    const file = await storage.getObjectEntityFile(input.objectPath);
    const [metadata] = await file.getMetadata();
    const actualSize = Number(metadata.size ?? 0);
    if (!actualSize || actualSize > MAX_IMAGE_BYTES || metadata.contentType !== input.contentType) {
      res.status(400).json({ error: "The image upload is incomplete or does not match its details." });
      return;
    }
    const [upload] = await db.insert(uploadsTable).values({
      userId: user.id,
      objectPath: input.objectPath,
      name: input.name.slice(0, 240),
      size: actualSize,
      contentType: input.contentType,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
    }).returning();
    if (!upload) {
      res.status(500).json({ error: "Image metadata could not be saved." });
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
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      res.status(400).json({ error: "The image has not finished uploading yet." });
      return;
    }
    req.log.error({ err: error }, "Could not save image metadata");
    res.status(500).json({ error: "Could not save the uploaded image." });
  }
});

router.get("/storage/objects/*objectPath", async (req, res): Promise<void> => {
  const user = await currentUser(req);
  if (!user) {
    res.status(401).json({ error: "Sign in to view this image." });
    return;
  }
  const rawPath = req.params.objectPath;
  const objectPath = `/objects/${Array.isArray(rawPath) ? rawPath.join("/") : rawPath}`;
  const [upload] = await db.select().from(uploadsTable).where(eq(uploadsTable.objectPath, objectPath)).limit(1);
  if (!upload) {
    res.status(404).json({ error: "Image not found." });
    return;
  }
  try {
    const file = await storage.getObjectEntityFile(objectPath);
    const response = await storage.downloadObject(file);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "Image not found." });
      return;
    }
    req.log.error({ err: error, objectId: upload.id }, "Could not serve uploaded image");
    res.status(500).json({ error: "Could not load the image." });
  }
});

export default router;
