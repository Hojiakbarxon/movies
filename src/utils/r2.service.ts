import { Injectable } from '@nestjs/common';
import {
    S3Client, PutObjectCommand, DeleteObjectCommand,
    CreateMultipartUploadCommand, UploadPartCommand,
    CompleteMultipartUploadCommand, AbortMultipartUploadCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { v4 as uuidv4 } from 'uuid';
import { extname } from 'path';

@Injectable()
export class R2Service {
    private readonly client: S3Client;
    private readonly bucket = process.env.R2_BUCKET_NAME as string;
    private readonly publicUrl = process.env.R2_PUBLIC_URL as string;

    constructor() {
        this.client = new S3Client({
            region: 'auto',
            endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
            credentials: {
                accessKeyId: process.env.R2_ACCESS_KEY_ID as string,
                secretAccessKey: process.env.R2_SECRET_ACCESS_KEY as string,
            },
        });
    }

    async upload(file: Express.Multer.File, folder: 'avatars' | 'posters' | 'movies'): Promise<string> {
        const key = `${folder}/${uuidv4()}${extname(file.originalname)}`;

        await this.client.send(
            new PutObjectCommand({
                Bucket: this.bucket,
                Key: key,
                Body: file.buffer,
                ContentType: file.mimetype,
            }),
        );

        return `${this.publicUrl}/${key}`;
    };

    async delete(fileUrl: string): Promise<void> {
        const key = fileUrl.replace(`${this.publicUrl}/`, '');
        await this.client.send(
            new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
        );
    };

    async startMultipart(folder: 'movies', filename: string, contentType: string, partCount: number) {
        const key = `${folder}/${uuidv4()}${extname(filename)}`;

        const { UploadId } = await this.client.send(
            new CreateMultipartUploadCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }),
        );

        const urls = await Promise.all(
            Array.from({ length: partCount }, (_, i) =>
                getSignedUrl(
                    this.client,
                    new UploadPartCommand({ Bucket: this.bucket, Key: key, UploadId, PartNumber: i + 1 }),
                    { expiresIn: 60 * 60 * 3 }, // 3 hours
                ),
            ),
        );

        return { key, uploadId: UploadId as string, urls };
    }

    async completeMultipart(key: string, uploadId: string, parts: { PartNumber: number; ETag: string }[]) {
        await this.client.send(
            new CompleteMultipartUploadCommand({
                Bucket: this.bucket,
                Key: key,
                UploadId: uploadId,
                MultipartUpload: { Parts: parts.sort((a, b) => a.PartNumber - b.PartNumber) },
            }),
        );
        return `${this.publicUrl}/${key}`;
    }

    async abortMultipart(key: string, uploadId: string) {
        await this.client.send(
            new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId }),
        );
    }
}