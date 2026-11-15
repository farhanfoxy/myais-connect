import { readFile } from 'node:fs/promises';
import { Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import sharp from 'sharp';
import { PrismaService } from '../database/prisma.service.js';
import { PRIVATE_STORAGE, type PrivateStorage } from '../storage/private-storage.js';
import { isActiveMembership } from './membership-lifecycle.js';

const maximumProfilePhotoBytes = 5 * 1024 * 1024;
const officialLogoUrl = new URL('../../../web/public/brand/myais-official-logo.jpg', import.meta.url);

function dateOnly(value: Date | null): string | null {
  return value?.toISOString().slice(0, 10) ?? null;
}

@Injectable()
export class MembershipsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(PRIVATE_STORAGE) private readonly storage?: PrivateStorage) {}

  async currentOwn(userId: string) {
    const membership = await this.prisma.client.membership.findFirst({
      where: { userId, status: 'ACTIVE' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        membershipNumber: true,
        membershipTypeCode: true,
        membershipTypeName: true,
        status: true,
        startDate: true,
        expiryDate: true,
        votingEligible: true,
        activatedAt: true,
        membershipType: { select: { code: true, name: true } },
      },
    });
    if (!membership || !isActiveMembership(membership)) return null;
    const { membershipType, ...safeMembership } = membership;
    return {
      ...safeMembership,
      membershipTypeCode: membership.membershipTypeCode ?? membershipType.code,
      membershipTypeName: membership.membershipTypeName ?? membershipType.name,
      startDate: dateOnly(membership.startDate),
      expiryDate: dateOnly(membership.expiryDate),
      activatedAt: membership.activatedAt?.toISOString() ?? null,
    };
  }

  async downloadOwnCard(userId: string) {
    const membership = await this.prisma.client.membership.findFirst({ where: { userId, status: 'ACTIVE' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { status: true,
        membershipNumber: true, membershipTypeName: true,
        startDate: true, expiryDate: true, membershipType: { select: { name: true, active: true } },
        user: { select: { fullName: true, email: true, photoUrl: true, profilePhotoObjectKey: true,
          memberProfileByUser: { select: { fullName: true } } } } } });
    if (!membership || !isActiveMembership(membership) || membership.membershipType.active !== true) {
      throw new NotFoundException('Active membership card not available');
    }
    const name = membership.user.memberProfileByUser?.fullName || membership.user.fullName || membership.user.email || 'MyAIS Member';
    const pdf = await PDFDocument.create(); const page = pdf.addPage([720, 450]);
    const regular = await pdf.embedFont(StandardFonts.Helvetica); const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const navy = rgb(0.02, 0.12, 0.23); const mint = rgb(0.66, 0.95, 0.88);
    const officialLogo = await pdf.embedJpg(await this.officialLogo());
    const profilePhoto = await this.profilePhoto(membership.user.profilePhotoObjectKey, membership.user.photoUrl);
    page.drawRectangle({ x: 0, y: 0, width: 720, height: 450, color: navy });
    page.drawCircle({ x: 690, y: 430, size: 175, color: rgb(0.02, 0.30, 0.40), opacity: 0.6 });
    page.drawCircle({ x: 20, y: 10, size: 135, color: rgb(0.02, 0.45, 0.48), opacity: 0.35 });
    page.drawText('MyAIS Connect', { x: 48, y: 382, size: 23, font: bold, color: rgb(0.93, 0.98, 1) });
    page.drawImage(officialLogo, { x: 522, y: 348, width: 150, height: 75 });
    page.drawText(this.pdfText(membership.membershipTypeName || membership.membershipType.name).toUpperCase(),
      { x: 164, y: 300, size: 14, font: bold, color: mint });
    page.drawText(this.pdfText(name), { x: 164, y: 252, size: 25, font: bold, color: rgb(1, 1, 1), maxWidth: 500 });
    if (profilePhoto) {
      const embeddedPhoto = await pdf.embedPng(profilePhoto);
      page.drawImage(embeddedPhoto, { x: 48, y: 224, width: 92, height: 92 });
    } else {
      page.drawCircle({ x: 94, y: 270, size: 46, color: rgb(0.05, 0.43, 0.50), opacity: 0.78 });
      const initials = this.initials(name); const initialsWidth = bold.widthOfTextAtSize(initials, 24);
      page.drawText(initials, { x: 94 - initialsWidth / 2, y: 262, size: 24, font: bold, color: rgb(0.86, 0.98, 0.97) });
    }
    page.drawText('MEMBER NUMBER', { x: 48, y: 177, size: 10, font: regular, color: rgb(0.65, 0.78, 0.85) });
    page.drawText(this.pdfText(membership.membershipNumber || 'Not available'), { x: 48, y: 151, size: 17, font: bold, color: rgb(1, 1, 1) });
    page.drawText('VALID FROM', { x: 390, y: 177, size: 10, font: regular, color: rgb(0.65, 0.78, 0.85) });
    page.drawText(dateOnly(membership.startDate) || 'Not specified', { x: 390, y: 151, size: 15, font: bold, color: rgb(1, 1, 1) });
    page.drawText('VALID UNTIL', { x: 535, y: 177, size: 10, font: regular, color: rgb(0.65, 0.78, 0.85) });
    page.drawText(dateOnly(membership.expiryDate) || 'Lifetime', { x: 535, y: 151, size: 15, font: bold, color: rgb(1, 1, 1) });
    page.drawLine({ start: { x: 48, y: 104 }, end: { x: 672, y: 104 }, thickness: 1, color: rgb(0.2, 0.48, 0.56) });
    page.drawText('Association for Information Systems Malaysia Chapter', { x: 48, y: 67, size: 12, font: regular,
      color: rgb(0.72, 0.84, 0.89) });
    const bytes = await pdf.save(); const fileName = this.pdfText(name).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Member';
    return { data: Buffer.from(bytes), filename: `MyAIS-Membership-Card-${fileName}.pdf` };
  }

  private pdfText(value: string): string {
    return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '?');
  }

  private async officialLogo(): Promise<Buffer> {
    return sharp(await readFile(officialLogoUrl)).extract({ left: 45, top: 35, width: 934, height: 535 })
      .resize({ width: 300, height: 150, fit: 'contain', background: '#f8fbfc' }).jpeg({ quality: 92 }).toBuffer();
  }

  private async profilePhoto(objectKey: string | null | undefined, legacyUrl: string | null | undefined): Promise<Buffer | null> {
    const candidates: string[] = [];
    if (objectKey && this.storage) {
      try { candidates.push((await this.storage.createDownloadTarget(objectKey, 60)).downloadUrl); } catch { /* Try legacy provenance. */ }
    }
    if (legacyUrl) candidates.push(legacyUrl);
    for (const candidate of candidates) {
      const bytes = await this.downloadImage(candidate);
      if (!bytes) continue;
      try {
        const mask = Buffer.from('<svg width="256" height="256"><circle cx="128" cy="128" r="128" fill="white"/></svg>');
        return await sharp(bytes, { limitInputPixels: 40_000_000 }).rotate().resize(256, 256, { fit: 'cover', position: 'centre' })
          .composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
      } catch { /* Try the next safe profile source. */ }
    }
    return null;
  }

  private async downloadImage(value: string): Promise<Buffer | null> {
    let url: URL;
    try { url = new URL(value); } catch { return null; }
    if (url.protocol !== 'https:') return null;
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5_000) });
      const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
      const contentLength = Number(response.headers.get('content-length') ?? 0);
      if (!response.ok || !contentType || !['image/jpeg', 'image/png', 'image/webp'].includes(contentType) ||
        (contentLength > 0 && contentLength > maximumProfilePhotoBytes)) return null;
      const data = Buffer.from(await response.arrayBuffer());
      return data.length <= maximumProfilePhotoBytes ? data : null;
    } catch { return null; }
  }

  private initials(value: string): string {
    const parts = this.pdfText(value).trim().split(/\s+/).filter(Boolean)
      .filter(part => !['mr', 'mr.', 'ms', 'ms.', 'mrs', 'mrs.', 'dr', 'dr.'].includes(part.toLowerCase()));
    return `${parts[0]?.[0] ?? 'M'}${parts.length > 1 ? parts.at(-1)?.[0] ?? '' : ''}`.toUpperCase();
  }
}
