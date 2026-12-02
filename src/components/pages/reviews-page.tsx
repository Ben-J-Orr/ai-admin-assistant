"use client"

import { useState, useEffect } from "react"
import { MessageSquare, Sparkles, Star, RefreshCw, Settings } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import type { AIReviewSettings } from "../../lib/storage"
import { storage, defaultAIReviewSettings } from "../../lib/storage"

interface DetectedReview {
  id: string
  reviewerName: string
  starRating: number
  reviewContent: string
  draftedReply?: string
  isDrafting?: boolean
}

export function ReviewsPage() {
  const [settings, setSettings] = useState<AIReviewSettings>(defaultAIReviewSettings)
  const [reviews, setReviews] = useState<DetectedReview[]>([])
  const [venueName, setVenueName] = useState<string | null>(null)
  const [isDraftingAll, setIsDraftingAll] = useState(false)
  const [draftProgress, setDraftProgress] = useState({ current: 0, total: 0 })

  // Load settings and saved drafts on mount + listen for changes
  useEffect(() => {
    storage.getAIReviewSettings().then(setSettings)
    
    // Listen for storage changes to update settings in real-time
    const handleStorageChange = () => {
      storage.getAIReviewSettings().then(setSettings)
    }
    
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener(handleStorageChange)
    }
    
    // Request reviews from content script
    window.parent.postMessage({ type: "smart-assistant-get-reviews" }, "*")
    
    // Listen for responses from content script
    const handleMessage = async (event: MessageEvent) => {
      if (event.data.type === "smart-assistant-reviews-data") {
        const newReviews = event.data.reviews || []
        // Load saved drafts and merge with detected reviews
        const savedDrafts = await storage.getDraftedReviews()
        const reviewsWithDrafts = newReviews.map((r: DetectedReview) => {
          const savedDraft = savedDrafts.find(d => d.reviewId === r.id)
          return savedDraft ? { ...r, draftedReply: savedDraft.draftedReply } : r
        })
        setReviews(reviewsWithDrafts)
        setVenueName(event.data.venueName || null)
      }
      if (event.data.type === "smart-assistant-draft-result") {
        const { reviewId, reply } = event.data
        // Save draft to storage
        await storage.saveDraft(reviewId, reply)
        setReviews(prev => prev.map(r => 
          r.id === reviewId 
            ? { ...r, draftedReply: reply, isDrafting: false }
            : r
        ))
        // Automatically fill the reply into the page
        window.parent.postMessage({
          type: "smart-assistant-fill-reply",
          reviewId,
          reply
        }, "*")
      }
      if (event.data.type === "smart-assistant-draft-error") {
        setReviews(prev => prev.map(r => 
          r.id === event.data.reviewId 
            ? { ...r, isDrafting: false }
            : r
        ))
        console.error("Draft error:", event.data.error)
      }
    }
    window.addEventListener("message", handleMessage)
    return () => {
      window.removeEventListener("message", handleMessage)
      if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
        chrome.storage.onChanged.removeListener(handleStorageChange)
      }
    }
  }, [])

  const refreshReviews = () => {
    window.parent.postMessage({ type: "smart-assistant-get-reviews" }, "*")
  }

  const draftReply = (review: DetectedReview) => {
    setReviews(prev => prev.map(r => 
      r.id === review.id ? { ...r, isDrafting: true } : r
    ))
    window.parent.postMessage({ 
      type: "smart-assistant-draft-reply",
      reviewId: review.id,
      settings
    }, "*")
  }

  const draftAllReplies = async () => {
    const pendingReviews = reviews.filter(r => !r.draftedReply)
    if (pendingReviews.length === 0) return

    setIsDraftingAll(true)
    setDraftProgress({ current: 0, total: pendingReviews.length })

    for (let i = 0; i < pendingReviews.length; i++) {
      setDraftProgress({ current: i + 1, total: pendingReviews.length })
      draftReply(pendingReviews[i])
      // Small delay between requests to avoid rate limiting
      await new Promise(resolve => setTimeout(resolve, 1000))
    }

    setIsDraftingAll(false)
  }

  const fillReply = (review: DetectedReview) => {
    if (!review.draftedReply) return
    window.parent.postMessage({
      type: "smart-assistant-fill-reply",
      reviewId: review.id,
      reply: review.draftedReply
    }, "*")
  }

  const pendingCount = reviews.filter(r => !r.draftedReply).length

  const renderStars = (rating: number) => {
    return (
      <div className="flex gap-0.5">
        {[1, 2, 3, 4, 5].map((star) => (
          <Star
            key={star}
            className={`h-4 w-4 ${
              star <= rating
                ? "fill-yellow-500 text-yellow-500"
                : "text-gray-300"
            }`}
          />
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {/* Stats Card */}
      <Card className="p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm text-muted-foreground">Pending reviews</p>
            <p className="text-4xl font-bold">{pendingCount}</p>
          </div>
          <div className="text-right">
            <p className="text-sm text-muted-foreground">Detected venue</p>
            <p className="font-semibold">{venueName && venueName.trim() ? venueName : "Unknown"}</p>
          </div>
        </div>
      </Card>

      {/* Bulk Action */}
      <div className="flex gap-2">
        <Button 
          onClick={draftAllReplies} 
          disabled={isDraftingAll || pendingCount === 0 || !settings.openaiApiKey} 
          className="flex-1" 
          size="lg"
        >
          {isDraftingAll ? (
            <>
              <div className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              Drafting {draftProgress.current} / {draftProgress.total}...
            </>
          ) : (
            <>
              <Sparkles className="mr-2 h-4 w-4" />
              Draft all replies
            </>
          )}
        </Button>
        <Button variant="outline" size="lg" onClick={refreshReviews}>
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      {!settings.openaiApiKey && (
        <Card className="p-3 border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
            <Settings className="h-4 w-4" />
            <p className="text-sm">
              Add your OpenAI API key in <strong>Settings</strong> to enable AI drafting
            </p>
          </div>
        </Card>
      )}

      <Separator />

      {/* Review Cards */}
      <div className="space-y-3">
        <h3 className="text-sm font-medium">
          {reviews.length > 0 ? `Reviews (${reviews.length})` : "No reviews detected"}
        </h3>

        {reviews.length === 0 && (
          <Card className="p-6">
            <div className="text-center text-muted-foreground">
              <MessageSquare className="mx-auto h-8 w-8 mb-2 opacity-50" />
              <p className="text-sm">Navigate to a reviews page to detect reviews</p>
              <Button variant="link" size="sm" onClick={refreshReviews} className="mt-2">
                <RefreshCw className="mr-1 h-3 w-3" />
                Refresh
              </Button>
            </div>
          </Card>
        )}

        {reviews.map((review) => (
          <Card key={review.id} className="p-3">
            <div className="space-y-2">
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-semibold">{review.reviewerName}</p>
                  <div className="mt-1">{renderStars(review.starRating)}</div>
                </div>
                {review.draftedReply && (
                  <Badge variant="secondary" className="bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200">
                    Drafted
                  </Badge>
                )}
              </div>
              
              <p className="text-sm text-muted-foreground line-clamp-3">
                "{review.reviewContent}"
              </p>

              {review.draftedReply && (
                <div className="rounded-lg bg-muted/50 p-3 text-sm">
                  <p className="text-xs font-medium text-muted-foreground mb-1">AI Draft:</p>
                  <p>{review.draftedReply}</p>
                </div>
              )}

              <div className="flex gap-2">
                {review.draftedReply ? (
                  <>
                    <Button 
                      variant="default" 
                      size="sm" 
                      className="flex-1"
                      onClick={() => fillReply(review)}
                    >
                      <MessageSquare className="mr-2 h-4 w-4" />
                      Use this reply
                    </Button>
                    <Button 
                      variant="outline" 
                      size="sm"
                      onClick={() => draftReply(review)}
                      disabled={review.isDrafting}
                    >
                      <RefreshCw className={`h-4 w-4 ${review.isDrafting ? 'animate-spin' : ''}`} />
                    </Button>
                  </>
                ) : (
                  <Button 
                    variant="outline" 
                    size="sm" 
                    className="w-full bg-transparent cursor-pointer"
                    onClick={() => draftReply(review)}
                    disabled={review.isDrafting || !settings.openaiApiKey}
                  >
                    {review.isDrafting ? (
                      <>
                        <div className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                        Drafting...
                      </>
                    ) : (
                      <>
                        <Sparkles className="mr-2 h-4 w-4" />
                        Draft reply
                      </>
                    )}
                  </Button>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}
