import { IsIn, IsInt, IsNotEmpty, IsString, Max, Min } from 'class-validator';

export class StartFileUploadDto {
    @IsString()
    @IsNotEmpty()
    filename: string;

    @IsIn(['video/mp4', 'video/webm', 'video/quicktime'], {
        message: 'Only MP4, WEBM, or MOV videos are allowed',
    })
    contentType: string;

    @IsInt()
    @Min(1)
    @Max(5 * 1024 * 1024 * 1024) // 5GB
    size: number;
}