import { Priority, TaskStatus } from "@prisma/client";
import { Type } from "class-transformer";
import { IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";

export enum TaskSortBy {
  CREATED_AT = "createdAt",
  DUE_DATE = "dueDate",
  PRIORITY = "priority",
  POSITION = "position",
}

export enum SortOrder {
  ASC = "asc",
  DESC = "desc",
}

export class QueryTaskDTO {
  @IsOptional() @IsIn(["true"])
  unreadOnly?: string;

  @IsOptional() @IsString() @MaxLength(7)
  calendarMonth?: string;

  @IsOptional() @IsIn(["true"])
  calendarUnscheduled?: string;

  @IsOptional() @IsIn(["true"])
  calendarSummary?: string;

  @IsOptional() @IsIn(["true", "false"])
  includeCustomFields?: string;
  @IsOptional() @IsString() @MaxLength(8000)
  customFilters?: string;
  @IsOptional() @IsUUID()
  customSortId?: string;
  @IsOptional() @IsEnum(SortOrder)
  customSortOrder?: SortOrder;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  projectId?: string;

  @IsOptional()
  @IsUUID()
  clientId?: string;

  @IsOptional()
  @IsString()
  workflowInstanceId?: string;

  @IsOptional()
  @IsString()
  assigneeId?: string;

  @IsOptional()
  @IsString()
  parentTaskId?: string;

  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  @IsOptional()
  @IsEnum(Priority)
  priority?: Priority;

  @IsOptional()
  @IsEnum(TaskSortBy)
  sortBy: TaskSortBy = TaskSortBy.CREATED_AT;

  @IsOptional()
  @IsEnum(SortOrder)
  sortOrder: SortOrder = SortOrder.DESC;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
