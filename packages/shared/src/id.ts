import { z } from "zod";

/**
 * ID yang datang dari luar. UUID boleh ditulis dengan huruf besar, tetapi database selalu
 * mengembalikan huruf kecil. Disamakan di sini, supaya perbandingan ID tidak pernah meleset.
 */
export const idSchema = z.uuid().toLowerCase();

/** ID yang dibuat di perangkat, contohnya ID pesan. */
export const clientIdSchema = z.uuidv7().toLowerCase();
