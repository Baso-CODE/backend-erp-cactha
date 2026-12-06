import { Allow, IsString, IsOptional, IsUUID, MaxLength, MinLength } from "class-validator";

export class CreateTaskCommentDTO {
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  comment!: string;

  @Allow()
  mentions?: unknown;

  @IsOptional()
  @IsUUID()
  parentCommentId?: string | null;
}
