import type { Room, RoomDetail, RoomInput, RoomStatus, RoomUpdateInput } from '../types';
import { api } from './client';

export interface RoomListParams {
  buildingId?: number;
  status?: RoomStatus;
}

export type FloorFilter = number | 'unset';

export interface RoomOptionParams {
  buildingId: number;
  floor?: FloorFilter;
  status?: RoomStatus;
  q?: string;
  roomId?: number;
}

export interface RoomOption {
  id: number;
  name: string;
  floor: number | null;
  baseRent: number;
  maxOccupants: number;
}

export const roomsApi = {
  floors: (buildingId: number, signal?: AbortSignal) =>
    api.get<(number | null)[]>('/rooms/floors', { params: { buildingId }, signal }).then((r) => r.data),
  options: (params: RoomOptionParams, signal?: AbortSignal) =>
    api.get<RoomOption[]>('/rooms/options', { params, signal }).then((r) => r.data),
  // axios tự bỏ các tham số undefined → không lọc thì không gửi lên
  list: (params: RoomListParams = {}) => api.get<Room[]>('/rooms', { params }).then((r) => r.data),
  get: (id: number) => api.get<RoomDetail>(`/rooms/${id}`).then((r) => r.data),
  create: (data: RoomInput) => api.post<Room>('/rooms', data).then((r) => r.data),
  update: (id: number, data: RoomUpdateInput) => api.patch<Room>(`/rooms/${id}`, data).then((r) => r.data),
  remove: (id: number) => api.delete(`/rooms/${id}`),
};
