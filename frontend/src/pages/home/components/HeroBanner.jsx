import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, ChevronLeft } from 'lucide-react';
import heroImg from '@/assets/hero.png';
import hero1Img from '@/assets/hero1.png';

// Slides สำหรับ carousel — สามารถเพิ่มรูปได้ตามต้องการ
const slides = [
  {
    id: 1,
    image: heroImg,
    alt: 'Rmuti Market Banner',
    link: '/products',
    ctaText: 'เริ่มช้อปเลย',
  },
  {
    id: 2,
    image: hero1Img,
    alt: 'บรรยากาศ มทร.อีสาน',
    link: '/products',
    ctaText: 'ดูสินค้าใหม่',
  },
];

export function HeroBanner() {
  const [current, setCurrent] = useState(0);
  const [touchStartX, setTouchStartX] = useState(0);

  const next = useCallback(() => {
    setCurrent((prev) => (prev + 1) % slides.length);
  }, []);

  const prev = useCallback(() => {
    setCurrent((prev) => (prev - 1 + slides.length) % slides.length);
  }, []);

  const handleTouchStart = (e) => {
    setTouchStartX(e.touches[0].clientX);
  };

  const handleTouchEnd = (e) => {
    const touchEndX = e.changedTouches[0].clientX;
    const diff = touchStartX - touchEndX;
    if (diff > 45) {
      next(); // swipe left -> next slide
    } else if (diff < -45) {
      prev(); // swipe right -> prev slide
    }
  };

  // Auto-slide every 5 seconds
  useEffect(() => {
    const timer = setInterval(next, 10000);
    return () => clearInterval(timer);
  }, [next]);

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="relative overflow-hidden rounded-2xl shadow-md sm:shadow-lg w-full group touch-pan-y"
    >
      {/* Slides */}
      <div
        className="flex transition-transform duration-500 ease-in-out"
        style={{ transform: `translateX(-${current * 100}%)` }}
      >
        {slides.map((slide) => (
          <div key={slide.id} className="w-full shrink-0 relative h-[145px] sm:h-[240px] md:h-[320px] lg:h-[380px]">
            <img
              src={slide.image}
              alt={slide.alt}
              className="w-full h-full object-cover object-center block select-none pointer-events-none"
            />

            {/* CTA Button overlay */}
            <div className="absolute bottom-[7%] left-[5%] z-10">
              <Link
                to={slide.link}
                className="inline-flex items-center gap-1 rounded-full bg-brand-500 px-2.5 py-1 sm:px-4 sm:py-1.5 text-[11px] sm:text-xs font-bold text-white shadow-md hover:bg-brand-600 hover:shadow-lg transition-all active:scale-95"
                style={{ boxShadow: '0 3px 14px rgba(249,115,22,0.4)' }}
              >
                <span>{slide.ctaText}</span>
                <ChevronRight className="w-3 h-3 sm:w-3.5 sm:h-3.5 stroke-[2.5]" />
              </Link>
            </div>
          </div>
        ))}
      </div>

      {/* Navigation Arrows */}
      {slides.length > 1 && (
        <>
          <button
            type="button"
            onClick={prev}
            aria-label="สไลด์ก่อนหน้า"
            className="absolute left-2 sm:left-3 top-1/2 -translate-y-1/2 z-20 flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full bg-white/90 text-gray-700 shadow-md hover:bg-white hover:text-brand-500 transition-all opacity-0 group-hover:opacity-100"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            onClick={next}
            aria-label="สไลด์ถัดไป"
            className="absolute right-2 sm:right-3 top-1/2 -translate-y-1/2 z-20 flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full bg-white/90 text-gray-700 shadow-md hover:bg-white hover:text-brand-500 transition-all opacity-0 group-hover:opacity-100"
          >
            <ChevronRight size={16} />
          </button>
        </>
      )}

      {/* Dot Indicators */}
      {slides.length > 1 && (
        <div className="absolute bottom-2 sm:bottom-2.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5">
          {slides.map((_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setCurrent(idx)}
              aria-label={`ไปยังสไลด์ที่ ${idx + 1}`}
              className={`rounded-full transition-all duration-300 ${
                idx === current
                  ? 'w-4 h-1.5 sm:w-5 sm:h-2 bg-brand-500'
                  : 'w-1.5 h-1.5 sm:w-2 sm:h-2 bg-white/75 hover:bg-white'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}