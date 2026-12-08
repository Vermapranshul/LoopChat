import React, { useState, useMemo } from 'react';
import { Search } from 'lucide-react';

interface EmojiItem {
  emoji: string;
  name: string;
  category: 'smileys' | 'people' | 'hearts' | 'nature' | 'food' | 'objects';
}

const EMOJI_DATABASE: EmojiItem[] = [
  // Smileys & Emotion
  { emoji: '😀', name: 'grinning face happy smile', category: 'smileys' },
  { emoji: '😃', name: 'grinning face big eyes smile', category: 'smileys' },
  { emoji: '😄', name: 'grinning face smiling eyes', category: 'smileys' },
  { emoji: '😁', name: 'beaming face smiling eyes', category: 'smileys' },
  { emoji: '😆', name: 'grinning squinting face haha', category: 'smileys' },
  { emoji: '😅', name: 'grinning sweat nervous', category: 'smileys' },
  { emoji: '😂', name: 'face tears joy lol laugh haha', category: 'smileys' },
  { emoji: '🤣', name: 'rolling on the floor laughing rofl lmao', category: 'smileys' },
  { emoji: '😊', name: 'smiling face blush pleasant', category: 'smileys' },
  { emoji: '😇', name: 'smiling face halo angel innocent', category: 'smileys' },
  { emoji: '🙂', name: 'slightly smiling face', category: 'smileys' },
  { emoji: '🙃', name: 'upside down face sarcasm silly', category: 'smileys' },
  { emoji: '😉', name: 'winking face flirt joke', category: 'smileys' },
  { emoji: '😌', name: 'relieved face calm peaceful', category: 'smileys' },
  { emoji: '😍', name: 'smiling face heart eyes love crush', category: 'smileys' },
  { emoji: '🥰', name: 'smiling face with hearts adore love', category: 'smileys' },
  { emoji: '😘', name: 'face blowing a kiss love romantic', category: 'smileys' },
  { emoji: '😋', name: 'face savoring food delicious yum', category: 'smileys' },
  { emoji: '😛', name: 'face with tongue playful', category: 'smileys' },
  { emoji: '😜', name: 'winking face with tongue crazy wild', category: 'smileys' },
  { emoji: '🤪', name: 'zany face goofy silly wacky', category: 'smileys' },
  { emoji: '😝', name: 'squinting face with tongue playful', category: 'smileys' },
  { emoji: '🤑', name: 'money mouth face rich cash dollar', category: 'smileys' },
  { emoji: '🤗', name: 'smiling face open hands hug warm', category: 'smileys' },
  { emoji: '🤭', name: 'face with hand over mouth oops giggle', category: 'smileys' },
  { emoji: '🤫', name: 'shushing face quiet secret hush', category: 'smileys' },
  { emoji: '🤔', name: 'thinking face hmm wonder puzzle', category: 'smileys' },
  { emoji: '🤐', name: 'zipper mouth face silent secret', category: 'smileys' },
  { emoji: '🤨', name: 'face with raised eyebrow suspicious skeptical', category: 'smileys' },
  { emoji: '😐', name: 'neutral face straight deadpan', category: 'smileys' },
  { emoji: '😑', name: 'expressionless face blank unamused', category: 'smileys' },
  { emoji: '😶', name: 'face without mouth mute quiet', category: 'smileys' },
  { emoji: '😏', name: 'smirking face mischievous suggestive', category: 'smileys' },
  { emoji: '😒', name: 'unamused face annoyed bored', category: 'smileys' },
  { emoji: '🙄', name: 'face rolling eyes whatever bored', category: 'smileys' },
  { emoji: '😬', name: 'grimacing face awkward tense yikes', category: 'smileys' },
  { emoji: '🤥', name: 'lying face pinocchio liar', category: 'smileys' },
  { emoji: '😔', name: 'pensive face sad dejected', category: 'smileys' },
  { emoji: '😪', name: 'sleepy face tired droop', category: 'smileys' },
  { emoji: '🤤', name: 'drooling face craving hungry delicious', category: 'smileys' },
  { emoji: '😴', name: 'sleeping face zzz snore tired', category: 'smileys' },
  { emoji: '😷', name: 'face with medical mask sick covid', category: 'smileys' },
  { emoji: '🤒', name: 'face with thermometer sick fever', category: 'smileys' },
  { emoji: '🤕', name: 'face with head bandage hurt injured', category: 'smileys' },
  { emoji: '🤢', name: 'nauseated face gross vomit disgust', category: 'smileys' },
  { emoji: '🤮', name: 'face vomiting puke barf sick', category: 'smileys' },
  { emoji: '🤧', name: 'sneezing face achoo allergy cold', category: 'smileys' },
  { emoji: '🥵', name: 'hot face sweating heat fever', category: 'smileys' },
  { emoji: '🥶', name: 'cold face freezing chill ice', category: 'smileys' },
  { emoji: '🥴', name: 'woozy face tipsy dizzy drunk', category: 'smileys' },
  { emoji: '😵', name: 'dizzy face shocked knockout', category: 'smileys' },
  { emoji: '🤯', name: 'exploding head mind blown shocked', category: 'smileys' },
  { emoji: '🤠', name: 'cowboy hat face western yeehaw', category: 'smileys' },
  { emoji: '🥳', name: 'partying face celebrate horn confetti', category: 'smileys' },
  { emoji: '😎', name: 'smiling face with sunglasses cool awesome', category: 'smileys' },
  { emoji: '🤓', name: 'nerd face geek glasses smart', category: 'smileys' },
  { emoji: '🧐', name: 'face with monocle curious examine', category: 'smileys' },
  { emoji: '😕', name: 'confused face unsure puzzled', category: 'smileys' },
  { emoji: '😟', name: 'worried face anxious concern', category: 'smileys' },
  { emoji: '🙁', name: 'slightly frowning face sad', category: 'smileys' },
  { emoji: '😮', name: 'face with open mouth surprised wow', category: 'smileys' },
  { emoji: '😯', name: 'hushed face shocked quiet', category: 'smileys' },
  { emoji: '😲', name: 'astonished face amazed shocked', category: 'smileys' },
  { emoji: '😳', name: 'flushed face embarrassed shy', category: 'smileys' },
  { emoji: '🥺', name: 'pleading face puppy eyes please begging', category: 'smileys' },
  { emoji: '😦', name: 'frowning face open mouth gasp', category: 'smileys' },
  { emoji: '😧', name: 'anguished face troubled stunned', category: 'smileys' },
  { emoji: '😨', name: 'fearful face scared terrified', category: 'smileys' },
  { emoji: '😰', name: 'anxious face with sweat nervous worry', category: 'smileys' },
  { emoji: '😥', name: 'sad relieved face phew close', category: 'smileys' },
  { emoji: '😢', name: 'crying face tear sad weeping', category: 'smileys' },
  { emoji: '😭', name: 'loudly crying face bawling heartbroken', category: 'smileys' },
  { emoji: '😱', name: 'face screaming in fear home alone shocked', category: 'smileys' },
  { emoji: '😖', name: 'confounded face distressed suffering', category: 'smileys' },
  { emoji: '😣', name: 'persevering face struggling endure', category: 'smileys' },
  { emoji: '😞', name: 'disappointed face let down regret', category: 'smileys' },
  { emoji: '😓', name: 'downcast face with sweat stress hard', category: 'smileys' },
  { emoji: '😩', name: 'weary face exhausted tired fed up', category: 'smileys' },
  { emoji: '😫', name: 'tired face frustrated exasperated', category: 'smileys' },
  { emoji: '🥱', name: 'yawning face bored sleepy', category: 'smileys' },
  { emoji: '😤', name: 'face with steam from nose proud triumph angry', category: 'smileys' },
  { emoji: '😡', name: 'enraged face pouting angry mad fury', category: 'smileys' },
  { emoji: '😠', name: 'angry face mad grr annoyed', category: 'smileys' },
  { emoji: '🤬', name: 'face with symbols on mouth cursing cuss swearing', category: 'smileys' },
  { emoji: '😈', name: 'smiling face with horns devil evil naughty', category: 'smileys' },
  { emoji: '👿', name: 'angry face with horns demon devil', category: 'smileys' },
  { emoji: '💀', name: 'skull dead skeleton dead lol', category: 'smileys' },
  { emoji: '☠️', name: 'skull crossbones danger poison pirate', category: 'smileys' },
  { emoji: '💩', name: 'pile of poo poop funny turd', category: 'smileys' },
  { emoji: '🤡', name: 'clown face circus foolish goofy', category: 'smileys' },
  { emoji: '👻', name: 'ghost spooky halloween boo', category: 'smileys' },
  { emoji: '👽', name: 'alien ufo extraterrestrial sci-fi', category: 'smileys' },
  { emoji: '🤖', name: 'robot bot android machine ai', category: 'smileys' },

  // People & Gestures
  { emoji: '👋', name: 'waving hand wave hello hi goodbye', category: 'people' },
  { emoji: '🤚', name: 'raised back of hand stop', category: 'people' },
  { emoji: '🖐️', name: 'hand with fingers splayed high five', category: 'people' },
  { emoji: '✋', name: 'raised hand stop high five wait', category: 'people' },
  { emoji: '🖖', name: 'vulcan salute spock star trek live long', category: 'people' },
  { emoji: '👌', name: 'ok hand perfect nice got it', category: 'people' },
  { emoji: '🤌', name: 'pinched fingers italian what you want', category: 'people' },
  { emoji: '🤏', name: 'pinching hand tiny little bit small', category: 'people' },
  { emoji: '✌️', name: 'victory hand peace two deuces', category: 'people' },
  { emoji: '🤞', name: 'crossed fingers good luck hope', category: 'people' },
  { emoji: '🤟', name: 'love-you gesture rock on ily', category: 'people' },
  { emoji: '🤘', name: 'sign of the horns rock metal concert', category: 'people' },
  { emoji: '🤙', name: 'call me hand shaka hang loose surf', category: 'people' },
  { emoji: '👈', name: 'backhand index pointing left direction', category: 'people' },
  { emoji: '👉', name: 'backhand index pointing right look there', category: 'people' },
  { emoji: '👆', name: 'backhand index pointing up look above', category: 'people' },
  { emoji: '🖕', name: 'middle finger rude insult offensive', category: 'people' },
  { emoji: '👇', name: 'backhand index pointing down look below', category: 'people' },
  { emoji: '☝️', name: 'index pointing up one point first', category: 'people' },
  { emoji: '👍', name: 'thumbs up like approve good yes ok', category: 'people' },
  { emoji: '👎', name: 'thumbs down dislike bad disapprove no', category: 'people' },
  { emoji: '✊', name: 'raised fist power strength resistance', category: 'people' },
  { emoji: '👊', name: 'oncoming fist bump punch bro hit', category: 'people' },
  { emoji: '🤛', name: 'left-facing fist bump greet', category: 'people' },
  { emoji: '🤜', name: 'right-facing fist bump greet', category: 'people' },
  { emoji: '👏', name: 'clapping hands applause bravo congrats good job', category: 'people' },
  { emoji: '🙌', name: 'raising hands celebrate praise hooray', category: 'people' },
  { emoji: '👐', name: 'open hands embrace welcome jazz hands', category: 'people' },
  { emoji: '🤲', name: 'palms up together pray offer holding', category: 'people' },
  { emoji: '🤝', name: 'handshake deal agreement partnership meet', category: 'people' },
  { emoji: '🙏', name: 'folded hands pray please thanks gratitude namaste', category: 'people' },
  { emoji: '💪', name: 'flexed biceps muscle strong power fitness gym', category: 'people' },
  { emoji: '💅', name: 'nail polish sassy glam slay beauty', category: 'people' },
  { emoji: '🤳', name: 'selfie phone camera photo taking picture', category: 'people' },

  // Hearts & Emotions
  { emoji: '❤️', name: 'red heart love passion romance', category: 'hearts' },
  { emoji: '🧡', name: 'orange heart friendship warmth care', category: 'hearts' },
  { emoji: '💛', name: 'yellow heart happiness bright loyalty', category: 'hearts' },
  { emoji: '💚', name: 'green heart nature organic jealousy', category: 'hearts' },
  { emoji: '💙', name: 'blue heart trust peace loyalty bro', category: 'hearts' },
  { emoji: '💜', name: 'purple heart magic royalty glamour bts', category: 'hearts' },
  { emoji: '🖤', name: 'black heart dark gothic sorrow emo', category: 'hearts' },
  { emoji: '🤍', name: 'white heart pure clean peace angle', category: 'hearts' },
  { emoji: '🤎', name: 'brown heart chocolate earthy cozy', category: 'hearts' },
  { emoji: '💔', name: 'broken heart heartbroken breakup sad hurt', category: 'hearts' },
  { emoji: '❣️', name: 'heart exclamation emphasis excited love', category: 'hearts' },
  { emoji: '💕', name: 'two hearts floating love affection', category: 'hearts' },
  { emoji: '💞', name: 'revolving hearts dizzy love dizzying', category: 'hearts' },
  { emoji: '💓', name: 'beating heart pulse heartbeat nervous', category: 'hearts' },
  { emoji: '💗', name: 'growing heart expanding love adoration', category: 'hearts' },
  { emoji: '💖', name: 'sparkling heart shiny glitter cute', category: 'hearts' },
  { emoji: '💘', name: 'heart with arrow cupid struck romance', category: 'hearts' },
  { emoji: '💝', name: 'heart with ribbon gift present love', category: 'hearts' },
  { emoji: '🔥', name: 'fire lit hot flame awesome burn', category: 'hearts' },
  { emoji: '✨', name: 'sparkles shiny clean magic stars', category: 'hearts' },
  { emoji: '⭐', name: 'star gold favorite rating celestial', category: 'hearts' },
  { emoji: '🌟', name: 'glowing star shine bright radiant', category: 'hearts' },
  { emoji: '💫', name: 'dizzy star shooting magic sparkle', category: 'hearts' },
  { emoji: '💥', name: 'collision explosion bang boom pow', category: 'hearts' },
  { emoji: '💯', name: 'hundred points keep it real perfect score true', category: 'hearts' },
  { emoji: '🎉', name: 'party popper celebrate congratulations fiesta', category: 'hearts' },
  { emoji: '🎊', name: 'confetti ball celebration congrats party', category: 'hearts' },

  // Nature & Animals
  { emoji: '🐶', name: 'dog face puppy pet animal bark canine', category: 'nature' },
  { emoji: '🐱', name: 'cat face kitten pet animal meow feline', category: 'nature' },
  { emoji: '🐭', name: 'mouse face rat rodent cute', category: 'nature' },
  { emoji: '🐹', name: 'hamster face rodent pet fluffy', category: 'nature' },
  { emoji: '🐰', name: 'rabbit face bunny easter cute pet', category: 'nature' },
  { emoji: '🦊', name: 'fox face cunning animal wild', category: 'nature' },
  { emoji: '🐻', name: 'bear face grizzly teddy forest', category: 'nature' },
  { emoji: '🐼', name: 'panda face bamboo cute animal bear', category: 'nature' },
  { emoji: '🐨', name: 'koala australia cute marsupial', category: 'nature' },
  { emoji: '🐯', name: 'tiger face wild feline stripes', category: 'nature' },
  { emoji: '🦁', name: 'lion face king beast mane jungle', category: 'nature' },
  { emoji: '🐮', name: 'cow face farm moo cattle', category: 'nature' },
  { emoji: '🐷', name: 'pig face farm oink pork', category: 'nature' },
  { emoji: '🐸', name: 'frog face toad ribbit pond green', category: 'nature' },
  { emoji: '🐵', name: 'monkey face chimp jungle playful', category: 'nature' },
  { emoji: '🐔', name: 'chicken hen farm cluck poultry', category: 'nature' },
  { emoji: '🐧', name: 'penguin bird antarctic ice tux', category: 'nature' },
  { emoji: '🐦', name: 'bird tweet flying animal nature', category: 'nature' },
  { emoji: '🐺', name: 'wolf face howling wild moon pack', category: 'nature' },
  { emoji: '🦄', name: 'unicorn magic horn fantasy colorful', category: 'nature' },
  { emoji: '🐝', name: 'honeybee bee honey buzz insect', category: 'nature' },
  { emoji: '🦋', name: 'butterfly insect beautiful transformation wings', category: 'nature' },
  { emoji: '🌸', name: 'cherry blossom flower sakura spring pink', category: 'nature' },
  { emoji: '🌹', name: 'rose flower romance red love plant', category: 'nature' },
  { emoji: '🌻', name: 'sunflower summer yellow sunny plant', category: 'nature' },
  { emoji: '🌴', name: 'palm tree tropical beach vacation summer', category: 'nature' },

  // Food & Drink
  { emoji: '🍏', name: 'green apple fruit healthy fresh crisp', category: 'food' },
  { emoji: '🍎', name: 'red apple fruit healthy fresh teacher', category: 'food' },
  { emoji: '🍐', name: 'pear fruit healthy juicy green', category: 'food' },
  { emoji: '🍊', name: 'tangerine orange citrus vitamin c fruit', category: 'food' },
  { emoji: '🍋', name: 'lemon citrus sour yellow fruit tart', category: 'food' },
  { emoji: '🍌', name: 'banana fruit potassium yellow sweet', category: 'food' },
  { emoji: '🍉', name: 'watermelon melon summer fruit juicy', category: 'food' },
  { emoji: '🍇', name: 'grapes wine fruit purple sweet bunch', category: 'food' },
  { emoji: '🍓', name: 'strawberry berry sweet red fruit', category: 'food' },
  { emoji: '🍒', name: 'cherries fruit pair sweet red', category: 'food' },
  { emoji: '🍑', name: 'peach fruit butt juicy sweet fuzzy', category: 'food' },
  { emoji: '🥭', name: 'mango fruit tropical sweet orange', category: 'food' },
  { emoji: '🍍', name: 'pineapple tropical fruit sweet hawaii', category: 'food' },
  { emoji: '🥑', name: 'avocado guacamole healthy green toast', category: 'food' },
  { emoji: '🍕', name: 'pizza slice cheese pepperoni fast food delicious', category: 'food' },
  { emoji: '🍔', name: 'hamburger burger cheeseburger fast food meat', category: 'food' },
  { emoji: '🍟', name: 'french fries chips fast food salty potato', category: 'food' },
  { emoji: '🌭', name: 'hot dog frankfurter sausage fast food bun', category: 'food' },
  { emoji: '🍿', name: 'popcorn movie cinema snack butter salty', category: 'food' },
  { emoji: '🍩', name: 'doughnut donut sweet pastry glaze bakery', category: 'food' },
  { emoji: '🍪', name: 'cookie chocolate chip baked sweet biscuit', category: 'food' },
  { emoji: '🎂', name: 'birthday cake celebration candles party pastry', category: 'food' },
  { emoji: '🍫', name: 'chocolate bar candy sweet cocoa dessert', category: 'food' },
  { emoji: '🍦', name: 'ice cream cone dessert dairy summer cold', category: 'food' },
  { emoji: '☕', name: 'hot beverage coffee tea espresso morning cafe', category: 'food' },
  { emoji: '🍺', name: 'beer mug drink alcohol pub cheers draft', category: 'food' },
  { emoji: '🍻', name: 'clinking beer mugs toast cheers alcohol celebrate', category: 'food' },

  // Objects & Symbols
  { emoji: '⚽', name: 'soccer ball football sports game match kick', category: 'objects' },
  { emoji: '🏀', name: 'basketball sports hoop slam dunk nba', category: 'objects' },
  { emoji: '🏈', name: 'american football sports nfl touchdown super bowl', category: 'objects' },
  { emoji: '⚾', name: 'baseball sports mlb strike pitch bat', category: 'objects' },
  { emoji: '🎾', name: 'tennis sports ball racket match court', category: 'objects' },
  { emoji: '🎮', name: 'video game controller gaming playstation xbox console', category: 'objects' },
  { emoji: '🎲', name: 'game die dice gamble casino luck board game', category: 'objects' },
  { emoji: '🏆', name: 'trophy champion win winner cup award tournament', category: 'objects' },
  { emoji: '🥇', name: '1st place medal gold first winner victory', category: 'objects' },
  { emoji: '🎯', name: 'bullseye direct hit target goal darts archery', category: 'objects' },
  { emoji: '🚀', name: 'rocket space launch moon to the moon fast ship', category: 'objects' },
  { emoji: '💡', name: 'light bulb idea bright genius innovation invent', category: 'objects' },
  { emoji: '📱', name: 'mobile phone smartphone iphone android device text', category: 'objects' },
  { emoji: '💻', name: 'laptop computer pc macbook work coding tech', category: 'objects' },
  { emoji: '📷', name: 'camera photo picture snapshot photography', category: 'objects' },
  { emoji: '🔍', name: 'magnifying glass search find inspect investigate', category: 'objects' },
  { emoji: '🔒', name: 'locked security privacy safe pad lock secret', category: 'objects' },
  { emoji: '🔑', name: 'key unlock access password security secret', category: 'objects' },
  { emoji: '🎁', name: 'wrapped gift present birthday holiday surprise', category: 'objects' },
  { emoji: '🎈', name: 'balloon birthday party celebration helium festive', category: 'objects' },
  { emoji: '🔔', name: 'bell notification alert chime ring notice', category: 'objects' },
  { emoji: '💰', name: 'money bag dollar rich wealth cash fortune', category: 'objects' },
  { emoji: '💵', name: 'dollar banknote cash money payment paper', category: 'objects' },
];

const CATEGORIES: { id: EmojiItem['category']; label: string; icon: string }[] = [
  { id: 'smileys', label: 'Smileys', icon: '😀' },
  { id: 'people', label: 'People', icon: '👋' },
  { id: 'hearts', label: 'Hearts', icon: '❤️' },
  { id: 'nature', label: 'Nature', icon: '🐶' },
  { id: 'food', label: 'Food', icon: '🍕' },
  { id: 'objects', label: 'Objects', icon: '🎮' },
];

interface EmojiPickerProps {
  onSelectEmoji: (emoji: string) => void;
  className?: string;
}

export default function EmojiPicker({ onSelectEmoji, className = '' }: EmojiPickerProps) {
  const [activeCategory, setActiveCategory] = useState<EmojiItem['category']>('smileys');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredEmojis = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return EMOJI_DATABASE.filter((item) => item.category === activeCategory);
    }
    return EMOJI_DATABASE.filter(
      (item) => item.name.toLowerCase().includes(q) || item.emoji.includes(q)
    );
  }, [searchQuery, activeCategory]);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`w-72 sm:w-80 h-96 bg-[#151a20] border border-[#27303a] rounded-2xl shadow-2xl flex flex-col overflow-hidden text-[#f4f7fa] animate-in fade-in zoom-in-95 duration-150 select-none ${className}`}
    >
      {/* Search Bar */}
      <div className="p-2.5 border-b border-[#27303a] bg-[#111418]">
        <div className="flex items-center gap-2 bg-[#1c232b] border border-[#2c3642] rounded-xl px-3 py-1.5 focus-within:border-[#087cff] transition">
          <Search className="w-4 h-4 text-[#64748b] shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search emoji..."
            className="w-full bg-transparent text-sm text-[#f4f7fa] placeholder-[#64748b] focus:outline-none"
            autoFocus
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-xs text-[#99a5b2] hover:text-[#f4f7fa]"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Category Tabs (shown when not searching) */}
      {!searchQuery && (
        <div className="flex items-center justify-between px-2 py-1.5 border-b border-[#27303a]/60 bg-[#151a20] shrink-0">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategory(cat.id)}
              className={`p-1.5 rounded-lg text-lg transition ${
                activeCategory === cat.id
                  ? 'bg-[#202731] scale-110 shadow-sm'
                  : 'hover:bg-[#1a2027] opacity-60 hover:opacity-100'
              }`}
              title={cat.label}
            >
              {cat.icon}
            </button>
          ))}
        </div>
      )}

      {/* Emoji Grid */}
      <div className="flex-1 overflow-y-auto p-3 scrollbar-none">
        {filteredEmojis.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-xs text-[#64748b]">
            <p className="text-2xl mb-1">🔍</p>
            <p>No emojis found</p>
          </div>
        ) : (
          <div className="grid grid-cols-7 gap-1">
            {filteredEmojis.map((item, idx) => (
              <button
                key={`${item.emoji}-${idx}`}
                type="button"
                onClick={() => onSelectEmoji(item.emoji)}
                className="w-9 h-9 flex items-center justify-center text-xl rounded-lg hover:bg-[#202731] hover:scale-125 active:scale-95 transition-transform cursor-pointer"
                title={item.name}
              >
                {item.emoji}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
