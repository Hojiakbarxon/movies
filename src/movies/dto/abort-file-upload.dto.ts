import { IsNotEmpty, IsString, Matches } from 'class-validator';

export class AbortFileUploadDto {
    @IsString()
    @Matches(/^movies\/[\w\-./]+$/, { message: 'Invalid key' })
    key: string;

    @IsString()
    @IsNotEmpty()
    uploadId: string;
}