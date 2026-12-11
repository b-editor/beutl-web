import { Hono } from "hono";
import discover from "./v3/discover";
import files from "./v3/files";
import storage from "./v3/storage";
import library from "./v3/library";
import packages from "./v3/packages";
import developerPackages from "./v3/developer-packages";
import users from "./v3/users";
import user from "./v3/user";
import app_ from "./v3/app";
import preview from "./v3/preview";
import remote from "./v3/remote";
import repos from "./v3/repos";
import git from "./v3/git";
import settingsSync from "./v3/settings-sync";
import feedback from "./v3/feedback";
import aiCapabilities from "./v3/ai/capabilities";
import aiImages from "./v3/ai/images";
import aiJobs from "./v3/ai/jobs";
import aiWorkspace from "./v3/ai/workspace";
import aiTranscriptions from "./v3/ai/transcriptions";
import aiTranslations from "./v3/ai/translations";
import aiVideos from "./v3/ai/videos";
import { apiOnErrorHandler } from "./api/error";

// basePath 無しの composed app。消費側 (Web route.ts / Worker) が
// プレフィックス (/api/v3) を付与してマウントする。
export const v3 = new Hono()
  .route("/discover", discover)
  .route("/files", files)
  .route("/storage", storage)
  .route("/account/library", library)
  .route("/packages", packages)
  .route("/developer/packages", developerPackages)
  .route("/users", users)
  .route("/user", user)
  .route("/ai/capabilities", aiCapabilities)
  .route("/ai/images", aiImages)
  .route("/ai", aiWorkspace)
  .route("/ai/jobs", aiJobs)
  .route("/ai/transcriptions", aiTranscriptions)
  .route("/ai/translations", aiTranslations)
  .route("/ai/videos", aiVideos)
  .route("/preview", preview)
  .route("/remote", remote)
  .route("/app", app_)
  .route("/repos", repos)
  .route("/git", git)
  .route("/settings-sync", settingsSync)
  .route("/feedback", feedback)
  .onError(apiOnErrorHandler);
