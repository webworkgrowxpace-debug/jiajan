function Icon({ size = 22, children }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}

export const BagIcon = () => <Icon><path d="M5 8h14l-1 12H6L5 8Z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></Icon>
export const SearchIcon = () => <Icon><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Icon>
export const CloseIcon = () => <Icon><path d="M6 6l12 12M18 6 6 18" /></Icon>
export const PlusIcon = () => <Icon size={18}><path d="M12 5v14M5 12h14" /></Icon>
export const MinusIcon = () => <Icon size={18}><path d="M5 12h14" /></Icon>
export const PlayIcon = () => <Icon><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></Icon>
export const PauseIcon = () => <Icon><path d="M9 6v12M15 6v12" strokeWidth="2.6" /></Icon>
export const BackIcon = () => <Icon><path d="m14.5 6-6 6 6 6" /></Icon>
export const NextIcon = () => <Icon><path d="m9.5 6 6 6-6 6" /></Icon>
export const UserIcon = () => <Icon><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></Icon>
export const ShareIcon = () => (
  <Icon size={17}>
    <circle cx="18" cy="5" r="2.6" />
    <circle cx="6" cy="12" r="2.6" />
    <circle cx="18" cy="19" r="2.6" />
    <path d="m8.3 13.3 7.4 4.4M15.7 6.3 8.3 10.7" />
  </Icon>
)
export const CopyIcon = () => (
  <Icon size={16}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </Icon>
)
export const CheckIcon = () => <Icon size={16}><path d="M5 12.5 9.5 17 19 7.5" /></Icon>
