import { Type } from 'class-transformer';
import {
    ArrayMinSize, IsArray, IsEnum, IsInt, IsNotEmpty,
    IsOptional, IsString, Matches, Min, ValidateNested,
} from 'class-validator';
import { VideoQuality } from '../entities/movie-file.entity';

export class UploadedPartDto {
    @IsInt()
    @Min(1)
    PartNumber: number;

    @IsString()
    @IsNotEmpty()
    ETag: string;
}

export class CompleteFileUploadDto {
    @IsString()
    @Matches(/^movies\/[\w\-./]+$/, { message: 'Invalid key' })
    key: string;

    @IsString()
    @IsNotEmpty()
    uploadId: string;

    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => UploadedPartDto)
    parts: UploadedPartDto[];

    @IsEnum(VideoQuality)
    quality: VideoQuality;

    @IsString()
    @IsOptional()
    language?: string;
}