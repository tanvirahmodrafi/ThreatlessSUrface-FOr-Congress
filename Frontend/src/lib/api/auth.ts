import {
  productLogin,
  productLogout,
  productRefreshToken,
  getMe as productGetMe,
  changePassword as productChangePassword,
  type ProductUser,
  type LoginResponse,
  type MeResponse,
} from "./product";

export type { ProductUser, LoginResponse };

export async function login(email: string, password: string): Promise<LoginResponse> {
  return productLogin(email, password);
}

export async function getMe(): Promise<ProductUser> {
  const res: MeResponse = await productGetMe();
  return res.user;
}

export async function refreshToken(): Promise<{ token: string }> {
  return productRefreshToken();
}

export async function logout(): Promise<void> {
  try {
    await productLogout();
  } catch {
    // Server may be unreachable; clear client state regardless.
  }
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  return productChangePassword(currentPassword, newPassword);
}
