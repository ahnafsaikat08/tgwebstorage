import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const fileRecordSchema = new Schema(
  {
    storage_engine: {
      type: String,
      enum: ["bot_api", "pyrogram"],
      default: "bot_api",
      required: true,
      index: true,
    },
    chat_id: {
      type: String,
      required: false,
      trim: true,
    },
    file_id: {
      type: String,
      required: false,
      trim: true,
    },
    message_id: {
      type: Number,
      required: true,
      index: true,
    },
    file_name: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    mime_type: {
      type: String,
      required: true,
      default: "application/octet-stream",
      trim: true,
    },
    file_size: {
      type: Number,
      required: true,
      min: 0,
    },
    uploaded_at: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    versionKey: false,
  }
);

export type FileRecordDoc = InferSchemaType<typeof fileRecordSchema> & {
  _id: mongoose.Types.ObjectId;
};

export const FileRecord: Model<FileRecordDoc> =
  (mongoose.models.FileRecord as Model<FileRecordDoc> | undefined) ||
  mongoose.model<FileRecordDoc>("FileRecord", fileRecordSchema);
