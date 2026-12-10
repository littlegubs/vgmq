import { Type } from 'class-transformer'
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsIn,
    IsInt,
    IsNotEmpty,
    IsString,
    Matches,
    Max,
    Min,
    ValidateNested,
} from 'class-validator'

export class MusicUploadFileDto {
    @IsString()
    @Matches(/.\.(mp3)$/i, { message: 'File must be a valid mp3 file!' })
    originalFilename: string

    @IsIn(['audio/mpeg', 'audio/mp3'], { message: 'File must be a valid mp3 file!' })
    mimeType: string

    @IsInt()
    @Min(1)
    @Max(157286400) // 150 MB
    size: number
}

export class RequestMusicUploadUrlsDto {
    @IsArray()
    @ArrayMinSize(1)
    @ArrayMaxSize(200)
    @ValidateNested({ each: true })
    @Type(() => MusicUploadFileDto)
    files: MusicUploadFileDto[]
}

export class FinalizeMusicUploadDto {
    @IsString()
    @IsNotEmpty()
    uploadId: string
}
